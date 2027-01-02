import { Modal, Offcanvas, Toast } from "@tabler/core";
import { PROFILE_TITLE } from "../functions/_lib/constants.js";
import { Activity, AlertTriangle, CheckCircle2, Copy, Database, Eye, EyeOff, Gauge, KeyRound,
	Lock, LogOut, Monitor, Moon, Plus, RefreshCw, Search, Server as ServerIcon, ShieldCheck,
	SlidersHorizontal, Sun, UserPlus, Users, createElement, createIcons } from "lucide";

createIcons({ icons: { Activity, AlertTriangle, CheckCircle2, Copy, Database, Eye, Gauge, KeyRound,
	Lock, LogOut, Monitor, Moon, Plus, RefreshCw, Search, Server: ServerIcon, ShieldCheck,
	SlidersHorizontal, Sun, UserPlus, Users }, attrs: { "aria-hidden": "true" } });

interface Server {
	id: string; name: string; enabled: number; enrolled: number; last_seen: number | null;
	applied_revision: number; inventory: string; vendor_total: number | null; vendor_used: number | null;
	vendor_reset: number | null; vendor_updated: number | null; vendor_error: string | null;
	veid: string | null; vendor_configured: number; vendor_local: number;
}
interface User {
	username: string; enabled: number; quota_bytes: number; period: number; up: number; down: number;
	reserved: number; expires_at: number; reset_day: number;
}
interface Overview {
	now: number; revision: number; summary: { complete: boolean; used: number; remaining: number };
	servers: Server[]; users: User[]; permissions: { username: string; server_id: string; nodes: string }[];
	audit: { action: string; target: string; created_at: number }[];
}
function element<T extends HTMLElement>(id: string, ctor: { new(): T }): T {
	const value = document.getElementById(id);
	if (!(value instanceof ctor)) throw new Error(`Missing ${id}`);
	return value;
}
const ui = (id: string) => element(id, HTMLElement);
const button = (id: string) => element(id, HTMLButtonElement);
const field = (id: string) => element(id, HTMLInputElement);
const message = ui("message");
const serverModal = new Modal("#server-modal");
const vendorModal = new Modal("#vendor-modal");
const drawer = new Offcanvas("#user-drawer");
const secretModal = new Modal("#secret-modal");
const confirmation = new Modal("#confirm-modal");
const secret = element("secret", HTMLTextAreaElement);
const userForm = element("user-edit", HTMLFormElement);
const loginForm = element("login", HTMLFormElement);
const colorScheme = window.matchMedia("(prefers-color-scheme: dark)");
let theme = "auto";
function activate(item: HTMLButtonElement, active: boolean) {
	item.classList.toggle("active", active);
	item.setAttribute("aria-pressed", String(active));
}
function updateTheme() {
	document.documentElement.dataset.bsTheme = theme === "auto" ? (colorScheme.matches ? "dark" : "light") : theme;
	for (const item of document.querySelectorAll<HTMLButtonElement>("[data-theme-mode]")) activate(item, item.dataset.themeMode === theme);
}
for (const item of document.querySelectorAll<HTMLButtonElement>("[data-theme-mode]")) {
	item.onclick = () => { theme = item.dataset.themeMode!; updateTheme(); };
}
updateTheme();
colorScheme.addEventListener("change", updateTheme);
let token = "", editing = false;
let data: Overview | null = null;

function notify(value: string, error = false) {
	const item = document.createElement("div");
	item.className = `toast p-3 ${error ? "text-danger" : "text-success"}`;
	item.setAttribute("role", error ? "alert" : "status");
	item.textContent = value;
	ui("toast-host").append(item);
	const toast = new Toast(item, { delay: error ? 8000 : 2500 });
	item.addEventListener("hidden.bs.toast", () => { toast.dispose(); item.remove(); });
	void toast.show();
}
const mount = location.pathname.replace(/\/$/, "") === "/subflow" ? "/subflow" : "";
async function api<T>(path: string, method = "GET", value?: unknown): Promise<T> {
	const response = await fetch(`${mount}/admin/${path}`, {
		method, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
		...(value === undefined ? {} : { body: JSON.stringify(value) }),
		cache: "no-store", redirect: "error",
	});
	const result = await response.json();
	if (!response.ok) throw new Error(result.error || `HTTP ${response.status}`);
	return result as T;
}
function bytes(value: number): string { return `${(value / 2 ** 30).toFixed(2)} GiB`; }
function date(value: number | null): string { return value ? new Date(value * 1000).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" }) : "未知 / 无"; }
function cell(row: HTMLTableRowElement, value: string) {
	const td = row.insertCell();
	td.dataset.label = row.closest("table")?.tHead?.rows[0]?.cells[td.cellIndex]?.textContent ?? "";
	td.textContent = value;
	return td;
}
function action(parent: HTMLElement, label: string, run: () => Promise<void> | void, destructive = false) {
	const button = document.createElement("button"); button.type = "button"; button.textContent = label;
	button.className = `btn btn-sm ${destructive ? "btn-outline-danger" : "btn-outline-secondary"}`;
	button.addEventListener("click", () => { void execute(run); }); parent.append(button);
}
function actions(row: HTMLTableRowElement): HTMLDivElement {
	const td = cell(row, ""); td.className = "actions-cell";
	const group = document.createElement("div"); group.className = "btn-list"; td.append(group); return group;
}
function emptyRow(body: HTMLTableSectionElement, columns: number, text: string) {
	const td = body.insertRow().insertCell(); td.textContent = text; td.colSpan = columns; td.className = "text-secondary text-center py-5";
}
let busy = false;
async function execute(run: () => Promise<void> | void) {
	if (busy) return;
	busy = true;
	message.hidden = true;
	const submits = document.querySelectorAll<HTMLButtonElement>("button[type=submit], #refresh");
	for (const item of submits) item.disabled = true;
	document.getElementById("refresh-icon")?.classList.add("sf-spin");
	try { await run(); }
	catch (error) {
		const reason = error instanceof Error ? error.message : "操作失败";
		message.textContent = reason;
		message.className = "alert alert-danger mb-0";
		message.hidden = false;
		if (document.querySelector(".modal.show, .offcanvas.show")) notify(reason, true);
	} finally {
		busy = false;
		for (const item of submits) item.disabled = false;
		document.getElementById("refresh-icon")?.classList.remove("sf-spin");
	}
}
function ask(title: string, description: string): Promise<boolean> {
	ui("confirm-title").textContent = title;
	ui("confirm-body").textContent = description;
	return new Promise(resolve => {
		let accepted = false;
		button("confirm-accept").onclick = () => { accepted = true; void confirmation.hide(); };
		ui("confirm-modal").addEventListener("hidden.bs.modal", () => resolve(accepted), { once: true });
		void confirmation.show();
	});
}
const profile = new URL(`${mount}/profiles/shadowrocket.conf`, location.origin).href;
ui("sr-profile-url").textContent = profile;
ui("sr-remarks").textContent = PROFILE_TITLE;
function formatLink(format: string) {
	const url = new URL(secret.value);
	if (format) url.searchParams.set("format", format);
	else url.searchParams.delete("format");
	secret.value = url.href;
	for (const item of document.querySelectorAll<HTMLButtonElement>("[data-sub-format]")) activate(item, item.dataset.subFormat === format);
}
for (const item of document.querySelectorAll<HTMLButtonElement>("[data-sub-format]")) {
	item.onclick = () => formatLink(item.dataset.subFormat!);
}
function reveal(value: string, subscription = false) {
	secret.value = subscription && mount ? value.replace(`${location.origin}/s/`, `${location.origin}${mount}/`) : value;
	ui("subscription-formats").hidden = ui("shadowrocket-profile-box").hidden = !subscription;
	ui("secret-kind-label").textContent = subscription ? `${PROFILE_TITLE} · 订阅链接` : "一次性注册凭证 · 1 小时内有效";
	if (subscription) formatLink("");
	button("reopen-secret").hidden = false;
	void secretModal.show();
}
async function copy(value: string) {
	try { await navigator.clipboard.writeText(value); notify("已复制到剪贴板"); }
	catch { notify("无法访问剪贴板，请选择内容后手动复制。", true); }
}
button("copy-secret").onclick = () => copy(secret.value);
button("copy-sr-profile").onclick = () => copy(profile);
button("reopen-secret").onclick = () => secretModal.show();
button("clear-secret").onclick = () => {
	secret.value = "";
	button("reopen-secret").hidden = true;
	void secretModal.hide();
};
function passwordToggle(id: string, target: string) {
	button(id).onclick = () => {
		const control = field(target);
		control.type = control.type === "password" ? "text" : "password";
		button(id).replaceChildren(createElement(control.type === "text" ? EyeOff : Eye, { class: "icon" }));
	};
}
passwordToggle("toggle-login-token", "login-token");
passwordToggle("toggle-vendor-key", "vendor-key");
function input(name: string): HTMLInputElement {
	const item = userForm.elements.namedItem(name);
	if (!(item instanceof HTMLInputElement)) throw new Error(`Missing ${name}`);
	return item;
}
function permissionForm(name: string) {
	const root = element("permissions", HTMLDivElement); root.replaceChildren();
	if (!data?.servers.length) { root.textContent = "暂无服务器，请先添加服务器。"; return; }
	for (const server of data.servers) {
		const group = document.createElement("fieldset");
		group.className = "bg-surface-secondary rounded p-2";
		group.dataset.server = server.id;
		const legend = document.createElement("legend");
		legend.className = "fs-4 mb-2"; legend.textContent = server.name;
		const options = document.createElement("div"); options.className = "sf-perm-nodes";
		group.append(legend, options); root.append(group);
		const current = data.permissions.find(p => p.username === name && p.server_id === server.id);
		const selected: string[] = current ? JSON.parse(current.nodes) : [];
		const nodes: { tag: string }[] = JSON.parse(server.inventory);
		for (const tag of new Set(["*", ...nodes.map(n => n.tag), ...selected])) {
			const label = document.createElement("label"); label.className = "sf-perm-pill form-check mb-0 me-2";
			const option = document.createElement("input"); option.type = "checkbox"; option.className = "form-check-input";
			option.value = tag; option.checked = selected.includes(tag);
			label.append(option, tag === "*" ? "全部节点（含以后新增）" : tag);
			options.append(label);
		}
		const [all, ...tags] = options.querySelectorAll("input");
		if (!all) throw new Error("缺少全部节点选项");
		all.onchange = () => { for (const tag of tags) tag.disabled = all.checked; };
		for (const tag of tags) tag.disabled = all.checked;
	}
}
function selectAll(checked: boolean) {
	for (const option of ui("permissions").querySelectorAll("input")) {
		option.checked = checked && option.value === "*";
		option.disabled = checked && option.value !== "*";
	}
}
button("perm-select-all").onclick = () => selectAll(true);
button("perm-clear-all").onclick = () => selectAll(false);
for (const item of userForm.querySelectorAll<HTMLButtonElement>("[data-quota-preset], [data-reset-preset]")) {
	item.onclick = () => {
		if (item.dataset.quotaPreset) input("quota").value = item.dataset.quotaPreset;
		else input("reset_day").value = item.dataset.resetPreset!;
	};
}
button("clear-user-expires").onclick = () => { input("expires").value = ""; };
function edit(user?: User) {
	editing = !!user; userForm.reset();
	input("username").readOnly = editing; input("username").value = user?.username || "";
	input("quota").value = String((user?.quota_bytes ?? 100 * 2 ** 30) / 2 ** 30);
	input("enabled").checked = user ? !!user.enabled : true;
	input("reset_day").value = String(user?.reset_day || 0);
	input("expires").value = user?.expires_at ? new Date((user.expires_at + 8 * 3600) * 1000).toISOString().slice(0, 10) : "";
	for (const name of ["quota", "reset_day", "expires"]) input(name).disabled = user?.username === "admin";
	for (const item of userForm.querySelectorAll<HTMLButtonElement>("[data-quota-preset], [data-reset-preset], #clear-user-expires")) {
		item.disabled = user?.username === "admin";
	}
	element("user-heading", HTMLHeadingElement).textContent = editing ? `编辑 ${user?.username}` : "创建用户";
	permissionForm(user?.username || "");
}
function progress(bar: HTMLProgressElement, used: number, total: number) {
	const percent = total > 0 ? used / total * 100 : 0;
	bar.hidden = total <= 0;
	bar.value = Math.min(100, percent);
	bar.className = `progress progress-sm sf-progress-${percent >= 90 ? "danger" : percent >= 75 ? "warn" : "ok"}`;
	return total > 0 ? `${percent.toFixed(1)}%` : "—";
}
function usage(row: HTMLTableRowElement, used: number, total: number) {
	const td = cell(row, `${bytes(used)} / ${bytes(total)}`);
	td.className = "sf-usage-cell";
	const bar = document.createElement("progress"); bar.max = 100;
	bar.setAttribute("aria-label", "流量使用比例");
	const percent = progress(bar, used, total);
	const note = document.createElement("small"); note.className = "text-secondary";
	note.textContent = `剩余 ${bytes(Math.max(0, total - used))} · ${percent}`;
	td.append(bar, note);
}
function statusOf(server: Server, now: number) {
	return !server.enabled ? "已暂停" : !server.enrolled ? "待注册" :
		server.last_seen && now - server.last_seen < 180 ? "在线" : "离线";
}
const tones = { "在线": "green", "待注册": "yellow", "离线": "red", "已暂停": "secondary" };
function filterRows(kind: string, columns: number, empty: string) {
	const body = element(kind === "audit" ? kind : `${kind}s`, HTMLTableSectionElement);
	const query = field(`${kind}-search`);
	query.setAttribute("aria-label", query.placeholder);
	const filters = document.querySelectorAll<HTMLButtonElement>(`[data-${kind}-filter]`);
	let selected = "all";
	function apply() {
		const term = query.value.trim().toLowerCase();
		body.querySelector(".empty-row")?.remove();
		let visible = 0;
		for (const row of body.rows) {
			row.hidden = (selected !== "all" && selected !== row.dataset.status) ||
				!(row.dataset.search ?? row.textContent ?? "").toLowerCase().includes(term);
			if (!row.hidden) visible++;
		}
		if (!visible) {
			emptyRow(body, columns, body.rows.length ? "没有匹配的记录，请调整筛选条件。" : empty);
			body.lastElementChild?.classList.add("empty-row");
		}
	}
	query.oninput = apply;
	for (const item of filters) {
		activate(item, item.classList.contains("active"));
		item.onclick = () => {
			selected = item.getAttribute(`data-${kind}-filter`)!;
			for (const option of filters) activate(option, option === item);
			apply();
		};
	}
	return apply;
}
const filterServers = filterRows("server", 6, "暂无服务器，添加服务器后即可开始管理。");
const filterUsers = filterRows("user", 6, "暂无用户。");
const filterAudit = filterRows("audit", 4, "暂无操作记录。");
const auditLabels = new Map([
	["server.create", "添加服务器"], ["server.update", "更新服务器"], ["server.retire", "退役服务器"],
	["server.enrollment", "重发注册凭证"], ["server.vendor", "更新套餐配置"],
	["user.create", "创建用户"], ["user.update", "更新用户"], ["user.reset", "重置额度"], ["user.token", "更换订阅"],
]);
async function refresh() {
	const overview = await api<Overview>("overview");
	data = overview;
	button("refresh").hidden = button("logout").hidden = false;
	element("dashboard", HTMLElement).hidden = false;
	element("section-nav", HTMLElement).hidden = false;
	element("login-layout", HTMLElement).hidden = true;
	const hasVendorData = data.summary.complete || data.servers.some(server => server.vendor_total !== null && server.vendor_used !== null);
	element("summary-used", HTMLElement).textContent = hasVendorData ? bytes(data.summary.used) : "—";
	element("summary-remaining", HTMLElement).textContent = hasVendorData ? bytes(data.summary.remaining) : "—";
	element("server-count", HTMLElement).textContent = String(data.servers.length);
	element("user-count", HTMLElement).textContent = String(data.users.length);
	const { now, revision, summary } = overview;
	const known = data.servers.filter(s => s.vendor_total !== null && s.vendor_used !== null).length;
	ui("summary").textContent = summary.complete ? "套餐数据完整" : hasVendorData ? `仅汇总已知数据 · ${known}/${data.servers.length} 台，可能过期` : "暂无套餐数据";
	ui("summary").className = `badge bg-${summary.complete ? "green" : "yellow"}-lt`;
	ui("freshness").textContent = `刷新于 ${date(now)}（上海时间）`;
	ui("revision-label").textContent = `NETWORK / 配置版本 ${revision}`;
	ui("summary-percent").textContent = progress(element("summary-progress", HTMLProgressElement), summary.used, summary.used + summary.remaining);
	ui("nav-server-count").textContent = String(data.servers.length);
	ui("nav-user-count").textContent = String(data.users.length);
	ui("nav-audit-count").textContent = String(data.audit.length);
	ui("server-breakdown").replaceChildren();
	for (const [state, tone] of Object.entries(tones)) {
		const count = data.servers.filter(s => statusOf(s, now) === state).length;
		if (state === "在线") ui("server-online-count").textContent = String(count);
		else {
			const badge = document.createElement("span"); badge.className = `badge bg-${tone}-lt`;
			badge.textContent = `${state} ${count}`; ui("server-breakdown").append(badge);
		}
	}
	const enrolled = data.servers.filter(s => s.enrolled && s.enabled);
	const synced = enrolled.filter(s => statusOf(s, now) === "在线" && s.applied_revision === revision).length;
	ui("sync-status-headline").textContent = enrolled.length ? `${synced} / ${enrolled.length}` : "—";
	ui("sync-status-note").textContent = "在线且版本一致 / 已注册并启用";
	ui("user-active-count").textContent = String(data.users.filter(u => u.enabled).length);
	const traffic = data.users.reduce((sum, u) => u.username === "admin" ? sum : sum + u.up + u.down, 0);
	ui("user-traffic-note").textContent = `普通用户各自本期合计 ${bytes(traffic)}`;
	const servers = element("servers", HTMLTableSectionElement); servers.replaceChildren();
	const vendorSelect = element("vendor-server", HTMLSelectElement); vendorSelect.replaceChildren();
	for (const server of data.servers) {
		const row = servers.insertRow();
		const tags = (JSON.parse(server.inventory) as { tag: string }[]).map(n => n.tag).join(" · ");
		row.dataset.search = `${server.name} ${server.id} ${tags}`;
		const identity = cell(row, server.name);
		const id = document.createElement("button"); id.className = "sf-id-chip btn btn-link d-block p-0 text-secondary";
		id.textContent = `${server.id.slice(0, 8)}… · 复制 ID`; id.title = server.id;
		id.onclick = () => copy(server.id);
		identity.append(id, tags);
		const status = statusOf(server, now);
		row.dataset.status = status;
		const statusCell = cell(row, "");
		const badge = document.createElement("span");
		badge.className = `badge bg-${tones[status]}-lt`;
		badge.textContent = status; statusCell.append(badge);
		cell(row, `${server.applied_revision} / ${data.revision}\n${date(server.last_seen)}`);
		if (server.vendor_configured && server.vendor_total !== null && server.vendor_used !== null) usage(row, server.vendor_used, server.vendor_total);
		else cell(row, !server.vendor_configured ? "未配置 KiwiVM" : server.vendor_error ? "采集失败" : "等待采集");
		const billing = cell(row, server.vendor_configured
			? `${server.vendor_reset ? date(server.vendor_reset) : "账期未知"}\n${server.vendor_local ? "节点" : "云端"} · ${server.vendor_updated ? date(server.vendor_updated) : "尚无数据"}` : "—");
		const stale = server.vendor_updated && (server.vendor_updated < now - 1800 || (server.vendor_reset ?? 0) <= now);
		if (server.vendor_error || stale) {
			const warning = document.createElement("div"); warning.className = "text-danger small";
			warning.textContent = server.vendor_error || "数据已过期"; billing.append(warning);
		}
		const controls = actions(row);
		action(controls, "重命名", () => openServer(server));
		action(controls, "套餐", () => openVendor(server.id));
		if (server.vendor_configured && !server.vendor_local) action(controls, "采集", async () => {
			try { await api(`servers/${server.id}/collect`, "POST", {}); }
			finally { await refresh(); }
		});
		action(controls, server.enabled ? "暂停" : "启用", async () => {
			if (!await ask(`${server.enabled ? "暂停" : "启用"} ${server.name}？`, "下次同步时生效，已发放额度不会转给其他服务器。")) return;
			await api(`servers/${server.id}`, "PUT", { name: server.name, enabled: !server.enabled }); await refresh();
		});
		action(controls, "移除", async () => {
			if (!await ask(`退役 ${server.name}？`, "历史用量和已发额度会保留；请先停止 VPS 上的服务，离线节点不能被即时撤销。此操作不能恢复原节点身份。")) return;
			await api(`servers/${server.id}`, "DELETE"); await refresh();
		}, true);
		if (!server.enrolled) action(controls, "重发注册凭证", async () => {
			if (!await ask(`重新签发 ${server.name} 的凭证？`, "原注册凭证将立即失效。")) return;
			const result = await api<{ enrollment_token: string }>(`servers/${server.id}/enrollment`, "POST", {});
			reveal(`Server: ${server.id}\nEnrollment token (1 hour): ${result.enrollment_token}`);
			await refresh();
		});
		const option = document.createElement("option"); option.value = server.id; option.textContent = server.name; vendorSelect.append(option);
	}
	filterServers();
	button("open-vendor-btn").disabled = button("open-vendor-card").disabled = !data.servers.length;
	const users = element("users", HTMLTableSectionElement); users.replaceChildren();
	for (const user of data.users) {
		const row = users.insertRow(), isAdmin = user.username === "admin";
		row.dataset.search = user.username;
		row.dataset.status = user.enabled ? "enabled" : "disabled";
		const reset = !user.reset_day ? "手动重置" : user.reset_day === 32 ? "月末重置" : `每月 ${user.reset_day} 日`;
		cell(row, user.username); cell(row, `${user.enabled ? "启用" : "停用"}${isAdmin ? "" : ` · 第 ${user.period} 期\n${reset}`}`);
		if (isAdmin) cell(row, "服务器套餐汇总；无个人计量");
		else usage(row, user.up + user.down, user.quota_bytes);
		const grants = data.permissions.filter(p => p.username === user.username && overview.servers.some(s => s.id === p.server_id) && JSON.parse(p.nodes).length);
		cell(row, isAdmin ? "不适用" : bytes(user.reserved));
		cell(row, `${user.expires_at ? date(user.expires_at) : "永久"}\n已授权 ${grants.length} 台服务器`);
		const controls = actions(row);
		action(controls, "编辑", () => { edit(user); void drawer.show(); });
		action(controls, "生成 / 更换订阅", async () => {
			if (!await ask(`更换 ${user.username} 的订阅？`, "生成新链接会立即使旧订阅链接失效，已下载的节点凭据不因此撤销。")) return;
			const result = await api<{ subscription_path: string }>(`users/${user.username}/token`, "POST", {});
			reveal(new URL(result.subscription_path, location.origin).href, true);
			await refresh();
		});
		if (!isAdmin) action(controls, "重置额度", async () => {
			if (!await ask(`重置 ${user.username} 的额度？`, "旧用量保留在历史记录中，离线机器在恢复同步前仍可能消费旧周期已发额度。")) return;
			await api(`users/${user.username}/reset`, "POST", {}); await refresh();
		});
	}
	filterUsers();
	const logs = element("audit", HTMLTableSectionElement); logs.replaceChildren();
	for (const entry of data.audit) {
		const row = logs.insertRow();
		cell(row, auditLabels.get(entry.action) ?? "其他操作"); cell(row, entry.action);
		cell(row, entry.target); cell(row, date(entry.created_at));
	}
	filterAudit();
}

loginForm.addEventListener("submit", event => {
	event.preventDefault();
	void execute(async () => {
		token = field("login-token").value;
		await refresh(); loginForm.reset();
	});
});
element("refresh", HTMLButtonElement).addEventListener("click", () => { void execute(refresh); });
element("logout", HTMLButtonElement).addEventListener("click", () => {
	token = ""; data = null; location.reload();
});
for (const id of ["new-user", "open-user-create-header"]) {
	button(id).onclick = () => { if (!busy) { edit(); void drawer.show(); } };
}
button("reset-user-form").onclick = () => edit();
let serverToEdit: Server | undefined;
const createHint = ui("server-modal-hint").textContent;
function openServer(server?: Server) {
	serverToEdit = server;
	field("server-name").value = server?.name ?? "";
	ui("server-modal-title").textContent = server ? "重命名服务器" : "添加服务器";
	ui("server-modal-hint").textContent = server ? "修改名称不会更换服务器身份或注册凭证。" : createHint;
	button("server-submit-btn").textContent = server ? "保存名称" : "创建并获取注册凭证";
	void serverModal.show();
}
for (const id of ["open-server-create", "open-server-create-header"]) {
	button(id).onclick = () => { if (!busy) openServer(); };
}
const vendorServer = element("vendor-server", HTMLSelectElement);
const localMode = field("vendor-local");
function updateVendorMode() {
	field("vendor-key").value = "";
	field("vendor-key").disabled = ui("vendor-key-box").hidden = localMode.checked;
	button("vendor-save").textContent = localMode.checked ? "保存节点配置" : "验证并保存";
}
function selectVendor() {
	const server = data?.servers.find(s => s.id === vendorServer.value);
	field("vendor-veid").value = server?.veid ?? "";
	localMode.checked = !!server?.vendor_local;
	localMode.disabled = !server?.enrolled;
	updateVendorMode();
}
function openVendor(id?: string) {
	if (id) vendorServer.value = id;
	selectVendor();
	void vendorModal.show();
}
vendorServer.onchange = selectVendor;
localMode.onchange = updateVendorMode;
for (const id of ["open-vendor-card", "open-vendor-btn"]) {
	button(id).onclick = () => { if (!busy) openVendor(); };
}
ui("vendor-modal").addEventListener("hidden.bs.modal", () => {
	element("vendor", HTMLFormElement).reset();
	field("vendor-key").type = "password";
	button("toggle-vendor-key").replaceChildren(createElement(Eye, { class: "icon" }));
});
element("server-create", HTMLFormElement).addEventListener("submit", event => {
	event.preventDefault(); const form = element("server-create", HTMLFormElement);
	void execute(async () => {
		const name = field("server-name").value;
		if (serverToEdit) {
			await api(`servers/${serverToEdit.id}`, "PUT", { name, enabled: !!serverToEdit.enabled });
			await serverModal.hide();
			await refresh();
			return;
		}
		const result = await api<{ id: string; enrollment_token: string }>("servers", "POST", { name });
		await serverModal.hide();
		reveal(`Server: ${result.id}\nEnrollment token (1 hour): ${result.enrollment_token}`);
		form.reset(); await refresh();
	});
});
element("vendor", HTMLFormElement).addEventListener("submit", event => {
	event.preventDefault(); const form = element("vendor", HTMLFormElement), values = new FormData(form);
	void execute(async () => {
		const server = values.get("server");
		const local = localMode.checked;
		await api(`servers/${server}/vendor`, "PUT", { veid: values.get("veid"), local, api_key: values.get("api_key") });
		await vendorModal.hide();
		form.reset();
		await refresh();
		notify(local ? "已启用节点上报" : "已保存并更新套餐用量");
	});
});
userForm.addEventListener("submit", event => {
	event.preventDefault();
	void execute(async () => {
		const name = input("username").value;
		const permissions = Array.from(ui("permissions").querySelectorAll("fieldset"))
			.map(group => ({
				server_id: group.dataset.server,
				nodes: Array.from(group.querySelectorAll<HTMLInputElement>("input:checked:enabled"), item => item.value),
			}))
			.filter(p => p.nodes.length);
		const result = await api<{ subscription_path?: string }>(editing ? `users/${name}` : "users", editing ? "PUT" : "POST", {
			username: name, enabled: input("enabled").checked, quota_bytes: Math.floor(Number(input("quota").value) * 2 ** 30),
			expires_at: input("expires").value ? Date.parse(`${input("expires").value}T00:00:00+08:00`) / 1000 : 0,
			reset_day: Number(input("reset_day").value), permissions,
		});
		await drawer.hide();
		if (result.subscription_path) reveal(new URL(result.subscription_path, location.origin).href, true);
		else notify("用户已保存");
		editing = false; await refresh(); edit();
	});
});
