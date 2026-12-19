import { isRecord } from "../functions/_lib/types.js";
import { bearer, body, decrypt, hash } from "./security.js";
import { HTTPError, json, text } from "./types.js";
import type { CentralEnv, ServerRow } from "./types.js";

export interface VendorTraffic {
	total: number;
	used: number;
	reset: number;
	multiplier: number;
}

// Only these locally constructed messages may be shown to administrators.
// Never forward provider messages or transport errors that can echo API keys.
class VendorError extends Error {}

function numeric(value: unknown, name: string): number {
	if ((typeof value !== "number" && typeof value !== "string") || String(value).trim() === "") {
		throw new VendorError(`KiwiVM missing ${name}`);
	}
	const result = Number(value);
	if (!Number.isFinite(result) || result < 0) throw new VendorError(`KiwiVM invalid ${name}`);
	return result;
}

export function parseTraffic(value: unknown): VendorTraffic {
	if (!isRecord(value)) throw new VendorError("KiwiVM response must be a JSON object");
	const code = value.error;
	if (code !== 0 && code !== "0") {
		const safeCode = typeof code === "number" && Number.isSafeInteger(code) ? String(code) :
			typeof code === "string" && /^\d{1,6}$/.test(code) ? code : "unknown";
		throw new VendorError(`KiwiVM API error ${safeCode}; check VEID, API key and API access restrictions`);
	}
	const multiplier = numeric(value.monthly_data_multiplier, "monthly_data_multiplier");
	if (multiplier <= 0) throw new VendorError("KiwiVM invalid multiplier");
	const total = Math.floor(numeric(value.plan_monthly_data, "plan_monthly_data") * multiplier);
	const used = Math.floor(numeric(value.data_counter, "data_counter") * multiplier);
	const reset = numeric(value.data_next_reset, "data_next_reset");
	if (![total, used, reset].every(Number.isSafeInteger) || reset <= 0) {
		throw new VendorError("KiwiVM traffic or reset exceeds supported range");
	}
	return { total, used, reset, multiplier };
}

function currentTraffic(value: unknown, now: number) {
	const traffic = parseTraffic(value);
	if (traffic.reset <= now) throw new VendorError("KiwiVM 返回的账期已过期，请稍后重新采集。");
	return traffic;
}

async function saveTraffic(env: CentralEnv, server: ServerRow, traffic: VendorTraffic, now: number) {
	return env.DB.prepare(`UPDATE servers SET vendor_total=?,vendor_used=?,vendor_reset=?,
		vendor_multiplier=?,vendor_updated=?,vendor_error=NULL
		WHERE id=? AND retired=0 AND veid=? AND vendor_secret IS ?`)
		.bind(traffic.total, traffic.used, traffic.reset, traffic.multiplier, now, server.id, server.veid, server.vendor_secret).run();
}

export async function reportTraffic(request: Request, env: CentralEnv, now: number) {
	const id = text(request.headers.get("x-subflow-server"), "server id");
	const server = await env.DB.prepare("SELECT * FROM servers WHERE id=? AND agent_hash=? AND retired=0")
		.bind(id, await hash(bearer(request))).first<ServerRow>();
	if (!server) throw new HTTPError(401, "invalid agent");
	const data = await body(request);
	if (!server.veid || server.vendor_secret !== null || data.veid !== server.veid) {
		throw new HTTPError(409, "节点采集未启用或 VEID 不匹配。");
	}
	if (data.failed === true) {
		await env.DB.prepare("UPDATE servers SET vendor_error=? WHERE id=? AND retired=0 AND veid=? AND vendor_secret IS NULL")
			.bind("节点采集失败，请检查本机 KiwiVM 配置与服务日志。", id, server.veid).run();
		return json({ ok: true });
	}
	try {
		const result = await saveTraffic(env, server, currentTraffic(data, now), now);
		if (!result.meta.changes) throw new HTTPError(409, "服务器配置已变更。");
	} catch (error) {
		if (error instanceof VendorError) throw new HTTPError(400, error.message);
		throw error;
	}
	return json({ ok: true });
}

export async function fetchTraffic(veid: string, apiKey: string, now: number): Promise<VendorTraffic> {
	try {
		const response = await fetch("https://api.64clouds.com/v1/getServiceInfo", {
			method: "POST",
			headers: { "user-agent": "Subflow/1.0 (KiwiVM traffic monitor)", accept: "application/json, text/plain" },
			body: new URLSearchParams({ veid, api_key: apiKey }),
			redirect: "manual",
			signal: AbortSignal.timeout(15000),
		});
		if (response.status === 403) throw new VendorError("KiwiVM HTTP 403：云端请求被拒绝。请检查 API 访问限制，或在服务器配置采集定时器后选择「由节点本机上报」。");
		if (!response.ok) throw new VendorError(`KiwiVM HTTP ${response.status}; check provider availability and API access restrictions`);
		const raw = await response.text();
		if (raw.length > 256 * 1024) throw new VendorError("KiwiVM response too large");
		let value: unknown;
		try { value = JSON.parse(raw); }
		catch { throw new VendorError("KiwiVM returned invalid JSON; provider may be unavailable or blocking the request"); }
		return currentTraffic(value, now);
	} catch (error) {
		// Transport exceptions may contain the original request. Only expose safe messages.
		throw new HTTPError(502, error instanceof VendorError ? error.message : "KiwiVM 请求失败或超时，请稍后重试。");
	}
}

export async function collectServer(env: CentralEnv, server: ServerRow, now: number): Promise<void> {
	if (!server.veid || !server.vendor_secret) return;
	let phase = "credential";
	try {
		const apiKey = await decrypt(server.vendor_secret, env.CREDENTIAL_KEY, server.id);
		phase = "request";
		const traffic = await fetchTraffic(server.veid, apiKey, now);
		phase = "persistence";
		await saveTraffic(env, server, traffic, now);
	} catch (error) {
		// Provider bodies and transport URLs can contain credentials; never persist them.
		console.error("Bandwagon collection failed", { server: server.id, phase, errorType: error instanceof Error ? error.name : "unknown" });
		const detail = error instanceof HTTPError ? error.message : phase === "credential" ?
			"KiwiVM credential decryption failed; verify the central encryption key and save the API key again" :
			"KiwiVM statistics could not be saved; retry collection";
		await env.DB.prepare("UPDATE servers SET vendor_error=? WHERE id=? AND vendor_secret=?")
			.bind(detail, server.id, server.vendor_secret).run();
	}
}

export function vendorSummary(servers: Pick<ServerRow, "vendor_total" | "vendor_used" | "vendor_updated" | "vendor_reset" | "vendor_error">[], now: number) {
	const complete = servers.length > 0 && servers.every(s => s.vendor_total !== null && s.vendor_used !== null &&
		s.vendor_updated !== null && s.vendor_updated >= now - 1800 && s.vendor_reset !== null &&
		s.vendor_reset > now && !s.vendor_error);
	let used = 0, remaining = 0;
	for (const server of servers) {
		if (server.vendor_used !== null && server.vendor_total !== null) {
			used += server.vendor_used;
			remaining += Math.max(0, server.vendor_total - server.vendor_used);
		}
	}
	if (!Number.isSafeInteger(used + remaining)) throw new Error("aggregate traffic overflow");
	return { complete, used, remaining, total: used + remaining };
}
