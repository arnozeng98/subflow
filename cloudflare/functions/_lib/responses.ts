/**
 * 统一的 HTTP 响应构造。
 *
 * 把响应的生成集中到一处，能让安全响应头（nosniff）、缓存策略与错误语义在网关的
 * 每一条代码路径上保持一致。
 */

import { CONTENT_TYPE, PROFILE_TITLE } from "./constants.js";
import { base64NoWrap } from "./links.js";

const SECURITY_HEADERS = Object.freeze({
	"x-content-type-options": "nosniff",
});

/** 一个成功的订阅响应，使用协商出的内容类型。 */
export function subscriptionResponse(body: string, contentType?: string, cacheControl?: string, userinfo?: string) {
	const headers: Record<string, string> = {
		"content-type": contentType || CONTENT_TYPE.PLAIN,
		"cache-control": cacheControl || "no-store",
		"content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(PROFILE_TITLE)}`,
		"profile-title": `base64:${base64NoWrap(PROFILE_TITLE)}`,
		"profile-update-interval": "24",
		...SECURITY_HEADERS,
	};
	if (userinfo) {
		// Shadowrocket、Clash Verge 等客户端会读取的标准配额/到期计量头。
		headers["Subscription-Userinfo"] = userinfo;
	}
	return new Response(body, {
		status: 200,
		headers,
	});
}

function errorResponse(status: number, message: string) {
	return new Response(message, {
		status,
		headers: {
			"content-type": CONTENT_TYPE.PLAIN,
			"cache-control": "no-store",
			...SECURITY_HEADERS,
		},
	});
}

/** 500：网关自身配置错误（缺少 VPS 基础 URL / token）。 */
export function misconfiguredResponse() {
	return errorResponse(500, "Service unavailable");
}

/** 502：VPS 数据 API 调用失败，或返回了无法使用的负载。 */
export function upstreamErrorResponse() {
	return errorResponse(502, "Bad gateway");
}
