import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";
import { fileURLToPath, URL } from "node:url";
import { join } from "node:path";
import { readFile } from "node:fs/promises";
import worker from "../worker.js";
import entry from "../subflow-entry.js";
import type { WorkerEnv } from "../worker.js";
import {
	MICROSOFT_DIRECT_SUFFIXES,
	MICROSOFT_PROXY_SUFFIXES,
	TEAMS_MEDIA_IPV4,
} from "../functions/_lib/templates/shared.js";
import { env, raw } from "./fixture.js";

test("Pages entry bundles into a self-contained browser ESM worker", async () => {
	const root = fileURLToPath(new URL("../..", import.meta.url));
	const result = await build({
		absWorkingDir: root,
		entryPoints: [join("cloudflare", "worker.ts")],
		bundle: true,
		write: false,
		format: "esm",
		platform: "browser",
		target: "es2022",
		metafile: true,
	});
	assert.equal(result.outputFiles.length, 1);
	const output = result.outputFiles[0];
	assert.ok(output);
	assert.match(output.text, /export\s*\{/);
	assert.doesNotMatch(output.text, /node:|require\(/);
	assert.ok(Object.values(result.metafile.outputs).every((entry) => entry.imports.length === 0));
});

test("admin CSS bundles Tabler without a remote stylesheet dependency", async () => {
	const result = await build({
		entryPoints: [fileURLToPath(new URL("../admin/admin.css", import.meta.url))],
		bundle: true, write: false, metafile: true,
	});
	assert.match(result.outputFiles[0]?.text || "", /\.form-control\s*\{/);
	assert.match(result.outputFiles[0]?.text || "", /\.table-responsive\s*\{/);
	assert.ok(Object.keys(result.metafile.inputs).some(path => path.includes("@tabler/core/")));
	assert.ok(Object.values(result.metafile.outputs).every((entry) =>
		entry.imports.every((item) => item.kind === "url-token" && item.path.startsWith("data:"))));
});

const ctx: Pick<ExecutionContext, "waitUntil" | "passThroughOnException"> = {
	waitUntil: () => {},
	passThroughOnException: () => {},
};

test("advanced-mode worker preserves one-segment GET routing and native missing routes", async (t) => {
	const upstream = t.mock.method(globalThis, "fetch", async () => Response.json(raw));
	for (const path of ["/", "/alice/extra", "/bad%2Fname", "/%E0%A4%A"]) {
		assert.equal((await worker.fetch(new Request(`https://sub.example${path}`), env, ctx)).status, 404);
	}
	assert.equal((await worker.fetch(new Request("https://sub.example/alice", { method: "POST" }), env, ctx)).status, 404);
	assert.equal(upstream.mock.callCount(), 0);
	assert.equal((await worker.fetch(new Request("https://sub.example/alice/"), env, ctx)).status, 200);
	assert.equal((await worker.fetch(new Request("https://sub.example/alice"), {}, ctx)).status, 500);
});

test("central Pages routing forwards agents and subscriptions, disables username routes and protects UI assets", async () => {
	const calls: string[] = [];
	const central: Pick<Fetcher, "fetch"> = { fetch: async (request: RequestInfo | URL) => {
		const url = typeof request === "string" ? request : request instanceof Request ? request.url : request.toString();
		calls.push(url); return Response.json({ ok: true });
	} };
	const assets: Pick<Fetcher, "fetch"> = { fetch: async (request: RequestInfo | URL) => {
		const url = new URL(request instanceof Request ? request.url : request.toString());
		if (url.pathname === "/index.html") return Response.redirect(new URL("/", url).toString(), 308);
		if (url.pathname !== "/") return new Response("Not Found", { status: 404 });
		return new Response("<html>test UI</html>", { headers: { "content-type": "text/html" } });
	} };
	const environment: WorkerEnv = { CENTRAL: central, ASSETS: assets };
	for (const path of ["/agent/enroll", "/agent/sync", "/admin/overview", "/s/" + "a".repeat(64)]) {
		assert.equal((await worker.fetch(new Request("https://sub.example" + path), environment, ctx)).status, 200);
	}
	assert.equal(calls.length, 4);
	assert.equal((await worker.fetch(new Request("https://sub.example/alice"), environment, ctx)).status, 404);
	for (const path of ["/", "/manage"]) {
		const ui = await worker.fetch(new Request("https://sub.example" + path), environment, ctx);
		assert.equal(ui.status, 200);
		assert.equal(ui.headers.get("location"), null);
		assert.equal(ui.headers.get("cache-control"), "no-store");
		assert.match(ui.headers.get("content-security-policy") || "", /frame-ancestors 'none'/);
		assert.match(ui.headers.get("content-security-policy") || "", /img-src data:/);
		assert.equal(await ui.text(), "<html>test UI</html>");
	}
});

test("subflow mount uses Pages only for public assets and preserves private request paths and origin", async t => {
	const origin = "https://arnozeng.com";
	const html = await readFile(new URL("../admin/index.html", import.meta.url), "utf8");
	const assets = t.mock.method(globalThis, "fetch", async (url: string) => {
		assert.equal(url, "https://subflow-arnozeng98.pages.dev/manage");
		return new Response(html, { headers: { "content-security-policy": "frame-ancestors 'none'" } });
	});
	const calls: Request[] = [];
	const CENTRAL: Pick<Fetcher, "fetch"> = { fetch: async input => {
		assert.ok(input instanceof Request);
		calls.push(input);
		return new Response("ok");
	} };
	const get = (path: string) => entry.fetch(new Request(origin + path), { CENTRAL });
	const home = await get("/subflow");
	assert.equal(home.headers.get("content-security-policy"), "frame-ancestors 'none'");
	const body = await home.text();
	assert.match(body, /src="\/subflow\/admin\.js"/);
	assert.match(body, /href="\/subflow\/admin\.css"/);
	const token = "e".repeat(64);
	await get(`/subflow/${token}?format=shadowrocket`);
	await entry.fetch(new Request(`${origin}/subflow/admin/users`, {
		method: "POST", headers: { origin, authorization: "Bearer test" }, body: "{}",
	}), { CENTRAL });
	assert.equal(calls[0]?.url, `${origin}/s/${token}?format=shadowrocket`);
	assert.equal(calls[1]?.url, `${origin}/admin/users`);
	assert.equal(calls[1]?.headers.get("origin"), origin);
	assert.equal(calls[1]?.headers.get("authorization"), "Bearer test");
	assert.equal(await calls[1]?.text(), "{}");
	for (const path of ["/", "/subflow/agent/sync", "/subflow/bad", `/subflow/${token}/extra`]) {
		assert.equal((await get(path)).status, 404);
	}
	assert.equal(calls.length, 2);
	assert.equal(assets.mock.callCount(), 1);
});

test("Shadowrocket remote profile is public in both modes without forwarding or embedding subscription credentials", async () => {
	const profile = await readFile(new URL("../profiles/shadowrocket.conf", import.meta.url), "utf8");
	assert.match(profile, /^# Subflow Shadowrocket CDN profile\r?\n/);
	assert.match(profile, /^encrypted-dns-server = https:\/\/1\.1\.1\.1\/dns-query$/m);
	assert.match(profile, /^ipv6 = false$/m);
	assert.match(profile, /^AND,\(\(PROTOCOL,UDP\),\(DEST-PORT,443\)\),REJECT-NO-DROP$/m);
	assert.doesNotMatch(profile, /^\[Proxy(?: Group)?\]|\b(?:vless|vmess|ss):\/\/|\/s\/[a-f0-9]{64}/m);
	let centralCalls = 0;
	const central: Pick<Fetcher, "fetch"> = { fetch: async () => { centralCalls++; return new Response("unexpected"); } };
	const assets: Pick<Fetcher, "fetch"> = { fetch: async (request: RequestInfo | URL) => {
		assert.ok(request instanceof Request);
		assert.equal(request.method, "GET");
		assert.equal(request.url, "https://sub.example/profiles/shadowrocket.conf");
		return new Response(profile);
	} };
	for (const environment of [{ ASSETS: assets }, { ASSETS: assets, CENTRAL: central }]) {
		const response = await worker.fetch(new Request("https://sub.example/profiles/shadowrocket.conf?ignored=value"), environment, ctx);
		assert.equal(response.status, 200);
		assert.equal(response.headers.get("cache-control"), "no-store");
		assert.match(response.headers.get("content-type") || "", /^text\/plain/);
		assert.equal(response.headers.get("x-content-type-options"), "nosniff");
		assert.equal(await response.text(), `#!MANAGED-CONFIG https://sub.example/profiles/shadowrocket.conf interval=86400 strict=false\n${profile}`);
		const head = await worker.fetch(new Request("https://sub.example/profiles/shadowrocket.conf", { method: "HEAD" }), environment, ctx);
		assert.equal(head.status, 200);
		assert.equal(await head.text(), "");
	}
	assert.equal(centralCalls, 0);
	assert.equal((await worker.fetch(new Request("https://sub.example/profiles/shadowrocket.conf"), {}, ctx)).status, 404);
	assert.equal((await worker.fetch(new Request("https://sub.example/profiles/shadowrocket.conf", { method: "POST" }), { ASSETS: assets }, ctx)).status, 404);
	const missing: Pick<Fetcher, "fetch"> = { fetch: async () => new Response("missing asset", { status: 404 }) };
	assert.equal((await worker.fetch(new Request("https://sub.example/profiles/shadowrocket.conf"), { ASSETS: missing }, ctx)).status, 404);
});

test("Shadowrocket routing keeps local exceptions ahead of community lists and proxy fallback", async () => {
	const profile = await readFile(new URL("../profiles/shadowrocket.conf", import.meta.url), "utf8");
	const rules = profile.replace(/\r\n/g, "\n").split("[Rule]\n")[1]?.split("\n[")[0]?.split("\n").filter((line) => line && !line.startsWith("#"));
	assert.ok(rules);
	const rule = (line: string) => {
		const index = rules.indexOf(line);
		assert.notEqual(index, -1, `Missing rule: ${line}`);
		return index;
	};
	const base = "https://cdn.jsdelivr.net/gh/ACL4SSR/ACL4SSR@master/Clash";
	const telegram = rule(`RULE-SET,${base}/Telegram.list,PROXY`);
	const china = rule(`RULE-SET,${base}/ChinaDomain.list,DIRECT`);
	const proxy = rule(`RULE-SET,${base}/ProxyGFWlist.list,PROXY`);
	assert.ok(rule("AND,((PROTOCOL,UDP),(DEST-PORT,443)),REJECT-NO-DROP") < telegram);
	assert.ok(rule("IP-CIDR,192.168.0.0/16,DIRECT") < telegram);
	assert.ok(rule("DOMAIN,images-cn.ssl-images-amazon.com,DIRECT") < telegram);
	assert.ok(rule("DOMAIN-SUFFIX,apple.com,DIRECT") < telegram);
	assert.ok(telegram < china && china < proxy);
	const microsoftDownload = rule("DOMAIN-SUFFIX,windowsupdate.com,DIRECT");
	const teamsMedia = rule("IP-CIDR,52.112.0.0/14,DIRECT,no-resolve");
	assert.ok(teamsMedia < telegram);
	assert.ok(!rules.includes("DOMAIN-SUFFIX,microsoft.com,DIRECT"));
	const microsoftRules = [
		...MICROSOFT_DIRECT_SUFFIXES.map((suffix) => `DOMAIN-SUFFIX,${suffix},DIRECT`),
		...MICROSOFT_PROXY_SUFFIXES.map((suffix) => `DOMAIN-SUFFIX,${suffix},PROXY`),
		...TEAMS_MEDIA_IPV4.map((cidr) => `IP-CIDR,${cidr},DIRECT,no-resolve`),
	];
	assert.deepEqual(rules.slice(microsoftDownload, teamsMedia + TEAMS_MEDIA_IPV4.length), microsoftRules);
	assert.ok(proxy < rule("GEOIP,CN,DIRECT"));
	assert.equal(rule("FINAL,PROXY"), rules.length - 1);
	assert.ok(!rules.some((line) => line.startsWith("DOMAIN-KEYWORD,aka,")));
});
