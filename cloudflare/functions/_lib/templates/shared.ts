/**
 * 各平台配置生成器的公用辅助函数。
 *
 * 将跨格式的小型通用逻辑（节点名称收集、引号转义）集中在一处，
 * 让每个生成器都能专注于自身的文件格式。
 */

import type { Node } from "../types.js";

/**
 * 微软服务分流（全球版 M365，非世纪互联）：
 * - 下载类 CDN 在国内有节点，直连更快；
 * - 其余服务（登录、Outlook、OneDrive/SharePoint、Teams 聊天等）直连需经过拥塞的
 *   跨境链路，默认走代理；
 * - Teams 实时音视频走微软与国内运营商合作的优化线路，直连质量更好。
 * 规则必须按 直连下载 → 代理域名 → Teams 媒体 IP 的顺序输出，这样带域名的
 * Teams 信令会先命中代理规则，只有裸 IP 的媒体流量才会直连。
 * 参考：https://learn.microsoft.com/microsoft-365/networking/microsoft-365-networking-china
 */
export const MICROSOFT_DIRECT_SUFFIXES = [
	"windowsupdate.com",
	"update.microsoft.com",
	"delivery.mp.microsoft.com",
	"download.microsoft.com",
	"officecdn.microsoft.com",
	"officecdn-microsoft-com.akamaized.net",
	"c2r.ts.cdn.office.net",
	"download.visualstudio.microsoft.com",
];

export const MICROSOFT_PROXY_SUFFIXES = [
	"microsoft.com",
	"microsoftonline.com",
	"microsoftonline-p.com",
	"msftauth.net",
	"msauth.net",
	"msftauthimages.net",
	"msauthimages.net",
	"live.com",
	"live.net",
	"office.com",
	"office.net",
	"office365.com",
	"outlook.com",
	"sharepoint.com",
	"onedrive.com",
	"1drv.com",
	"1drv.ms",
	"skype.com",
	"lync.com",
	"microsoftteams.com",
	"windows.com",
	"windows.net",
];

export const TEAMS_MEDIA_IPV4 = ["52.112.0.0/14", "52.122.0.0/15"];
export const TEAMS_MEDIA_IPV6 = ["2603:1063::/38"];

/** 按顺序返回所有节点的显示名称。 */
export function nodeNames(nodes: Node[]) {
	return nodes.map((node) => node.name);
}

/** 将值加上双引号，以便安全地嵌入 YAML 标量中。 */
export function yamlQuote(value: string | null | undefined) {
	return `"${String(value ?? "").replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;
}

/** 将代码块的每一行都缩进 `spaces` 个空格。 */
export function indent(block: string, spaces: number) {
	const pad = " ".repeat(spaces);
	return block
		.split("\n")
		.map((line) => (line ? pad + line : line))
		.join("\n");
}
