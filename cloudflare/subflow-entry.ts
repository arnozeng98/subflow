interface EntryEnv {
	CENTRAL: Pick<Fetcher, "fetch">;
}

const pages = "https://subflow-arnozeng98.pages.dev";

export default {
	async fetch(request: Request, env: EntryEnv): Promise<Response> {
		const url = new URL(request.url);
		if (url.origin !== "https://arnozeng.com") return new Response("Not Found", { status: 404 });
		const path = url.pathname;
		const subscription = /^\/subflow\/([a-f0-9]{64})$/.exec(path);
		if (path.startsWith("/subflow/admin/") || subscription) {
			url.pathname = subscription ? `/s/${subscription[1]}` : path.slice("/subflow".length);
			return env.CENTRAL.fetch(new Request(url, request));
		}

		const home = path === "/subflow" || path === "/subflow/";
		if (["GET", "HEAD"].includes(request.method) && (home || [
			"/subflow/admin.css", "/subflow/admin.js", "/subflow/profiles/shadowrocket.conf",
		].includes(path))) {
			const asset = await fetch(pages + (home ? "/manage" : path.slice("/subflow".length)), { redirect: "manual" });
			if (!asset.ok) return new Response("Asset unavailable", { status: 502 });
			const headers = new Headers(asset.headers);
			if (!home) return new Response(request.method === "HEAD" ? null : asset.body, { headers });
			for (const key of ["content-length", "content-encoding", "etag"]) headers.delete(key);
			const html = (await asset.text()).replaceAll('="/admin.', '="/subflow/admin.');
			return new Response(request.method === "HEAD" ? null : html, { headers });
		}
		return new Response("Not Found", { status: 404, headers: { "cache-control": "no-store" } });
	},
} satisfies ExportedHandler<EntryEnv>;
