import { buildNodes } from "../functions/_lib/protocol.js";
import { isRawPayload } from "../functions/_lib/types.js";
import type { Node } from "../functions/_lib/types.js";
import { resolveConfig } from "../functions/_lib/config.js";
import { generate } from "../functions/_lib/templates/index.js";
import { negotiateFormat } from "../functions/_lib/format.js";
import { subscriptionResponse } from "../functions/_lib/responses.js";
import { hash } from "./security.js";
import { vendorSummary } from "./bandwagon.js";
import { HTTPError } from "./types.js";
import type { CentralEnv, ServerRow, UserRow } from "./types.js";

function subscriptionName(name: string): string {
	if (/^us-/i.test(name)) return `🇺🇸 ${name}`;
	if (/^ca-/i.test(name)) return `🇨🇦 ${name}`;
	return name;
}

export async function subscription(request: Request, env: CentralEnv, token: string, now: number): Promise<Response> {
	if (!/^[a-f0-9]{64}$/.test(token)) throw new HTTPError(404, "not found");
	const user = await env.DB.prepare("SELECT * FROM users WHERE token_hash=?").bind(await hash(token)).first<UserRow>();
	if (!user || !user.enabled || (user.expires_at > 0 && user.expires_at <= now)) throw new HTTPError(404, "not found");
	const rows = await env.DB.prepare(`SELECT p.payload,s.name,s.id,a.nodes FROM payloads p
		JOIN servers s ON s.id=p.server_id JOIN permissions a ON a.server_id=s.id AND a.username=p.username
		JOIN users u ON u.username=p.username
		WHERE p.username=? AND s.enabled=1 AND p.revision>=u.revision AND p.updated_at>=?
			AND json_array_length(a.nodes)>0 ORDER BY s.id`).bind(user.username, now - 300)
		.all<{ payload: string; name: string; id: string; nodes: string }>();
	const nodes: Node[] = [];
	const servers = rows.results.map(row => ({ ...row, name: subscriptionName(row.name) }));
	servers.sort((a, b) => Number(b.name.startsWith("🇺🇸")) - Number(a.name.startsWith("🇺🇸")));
	for (const row of servers) {
		const payload: unknown = JSON.parse(row.payload);
		if (!isRawPayload(payload)) throw new Error("corrupt stored subscription");
		const allowed: unknown = JSON.parse(row.nodes);
		if (!Array.isArray(allowed) || !allowed.every(n => typeof n === "string")) throw new Error("corrupt stored permission");
		payload.inbounds = payload.inbounds.filter(inbound => allowed.includes("*") || (inbound.tag !== undefined && allowed.includes(inbound.tag)));
		const serverNodes = buildNodes(payload);
		const serverName = servers.filter(server => server.name === row.name).length > 1
			? `${row.name} [${row.id}]` : row.name;
		for (const [index, node] of serverNodes.entries()) {
			const name = serverNodes.length === 1 ? serverName : `${serverName} / ${node.protocol} #${index + 1}`;
			nodes.push({ ...node, name });
		}
	}
	if (!nodes.length) throw new HTTPError(503, "no recently synchronized nodes");
	let usedUp = 0, usedDown = 0, total = user.quota_bytes;
	let includeUsage = true;
	if (user.username === "admin") {
		const servers = await env.DB.prepare("SELECT vendor_total,vendor_used,vendor_updated,vendor_reset,vendor_error FROM servers WHERE retired=0")
			.all<ServerRow>();
		const summary = vendorSummary(servers.results, now);
		// Provider statistics are optional metadata, not node readiness.
		includeUsage = summary.complete;
		usedDown = summary.used;
		total = summary.total;
	} else {
		const usage = await env.DB.prepare("SELECT COALESCE(SUM(up),0) AS up,COALESCE(SUM(down),0) AS down FROM usage WHERE username=? AND period=?")
			.bind(user.username, user.period).first<{ up: number; down: number }>();
		usedUp = usage?.up || 0;
		usedDown = usage?.down || 0;
		if (usedUp + usedDown >= total) throw new HTTPError(404, "not found");
	}
	const config = resolveConfig(env);
	const format = negotiateFormat(new URL(request.url).searchParams.get("format"), request.headers.get("user-agent"), config.defaultFormat);
	const output = await generate(format, nodes, config);
	const usage = `upload=${usedUp}; download=${usedDown}; total=${total}${user.expires_at ? `; expire=${user.expires_at}` : ""}`;
	return subscriptionResponse(output.body, output.contentType, "no-store", includeUsage ? usage : undefined);
}
