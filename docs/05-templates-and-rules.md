# 05 · Templates & rules

Generated configurations reference community rule sources using each client's
native remote-rule mechanism. subflow does not re-host rule data. Availability
and freshness depend on the upstream, CDN and client.

## Rule sources

| Format | Groups / skeleton | Rules referenced from |
| --- | --- | --- |
| Clash / Mihomo | ACL4SSR-style proxy groups | [Loyalsoldier/clash-rules](https://github.com/Loyalsoldier/clash-rules) `rule-providers` |
| sing-box | official route/dns layout | [SagerNet/sing-geosite](https://github.com/SagerNet/sing-geosite) + [sing-geoip](https://github.com/SagerNet/sing-geoip) remote `rule_set` |
| Surge | policy groups | [blackmatrix7/ios_rule_script](https://github.com/blackmatrix7/ios_rule_script) `RULE-SET` (archived) |
| Quantumult X | policy + filters | blackmatrix7 `filter_remote` (archived) |
| Shadowrocket | base64 URI list; separate settings profile | [ACL4SSR](https://github.com/ACL4SSR/ACL4SSR) `RULE-SET` in the settings profile |
| Universal | base64 URI list | n/a |

The client fetches referenced rules separately from the configuration. Refresh
behavior depends on the client and its settings; a successful configuration
update does not guarantee that each rule list was refreshed. CDN caching can
also delay upstream changes. blackmatrix7 was archived in November 2026, so its
existing Surge and Quantumult X defaults should not be assumed to receive updates.
Operators can override their rule source as described below.

## How a config is built

1. The gateway normalizes the user's nodes ([protocol.ts](../cloudflare/functions/_lib/protocol.ts)).
2. The matching generator under [cloudflare/functions/_lib/templates/](../cloudflare/functions/_lib/templates)
   builds the proxies/outbounds, the proxy/policy groups, and the rule references.
3. The result is returned with the correct content type.

sing-box output is validated with a JSON round-trip before it is returned, so the
gateway never emits a config the client cannot parse.

## Caching

When a base-template override URL is configured (see below), the fetched text is
cached in the Cloudflare **Cache API** (`caches.default`) for
`TEMPLATE_CACHE_TTL_SECONDS` (default 6h). The first request after expiry refetches;
others are served from cache. A fetch failure is non-fatal — the built-in complete
skeleton is used instead, so a flaky source never breaks subscriptions.

The remote *rule sources* themselves are fetched by the **client**, not by
subflow, so they are not subject to this cache.

## Overriding sources

All sources are environment variables (see
[04 · Secrets & configuration](04-secrets-and-config.md)). Common reasons to override:

- **Pin a mirror** (e.g. a faster CDN or a self-hosted copy):
  set `SUBFLOW_CLASH_RULES_BASE`, `SUBFLOW_SINGBOX_GEOSITE_BASE`, etc.
- **Pin a version** instead of `@release` / `@master` / `rule-set` (latest).
- **Use a fully custom base template**: set `SUBFLOW_<FORMAT>_TEMPLATE_URL`. For
  Clash, the template may contain the markers `#SUBFLOW_PROXIES`,
  `#SUBFLOW_GROUPS`, `#SUBFLOW_PROVIDERS`, `#SUBFLOW_RULES`, which are replaced
  with the generated sections; otherwise the built-in skeleton is used. For
  sing-box, the override JSON's `outbounds` array is replaced with the generated
  outbounds.

## Microsoft services

All formats emit the same built-in Microsoft rules, defined once in
[templates/shared.ts](../cloudflare/functions/_lib/templates/shared.ts) and
mirrored in [profiles/shadowrocket.conf](../cloudflare/profiles/shadowrocket.conf).
They target global Microsoft 365, not the 21Vianet-operated China cloud. They
run ahead of the community lists, in this order:

1. **Download CDNs → direct.** This covers Windows Update, Office installers and
   `download.microsoft.com`, which have domestic CDN nodes.
2. **Other Microsoft 365 → `Ⓜ️ 微软服务`, which defaults to proxy.** This covers
   sign-in, Outlook, OneDrive/SharePoint, and Teams chat and files. Direct access
   crosses congested cross-border links. Shadowrocket uses `PROXY` directly.
3. **Teams real-time media IPs → direct.** These are `52.112.0.0/14`,
   `52.122.0.0/15` and `2603:1063::/38`. Microsoft routes this traffic over an
   optimized carrier path in China; see
   [Microsoft's guidance](https://learn.microsoft.com/microsoft-365/networking/microsoft-365-networking-china).

Teams signaling still uses domain-based connections, so it matches step 2 before
the IP rules. Users can switch `Ⓜ️ 微软服务` back to direct in the client.

## Defaults

The default source bases are defined once in
[cloudflare/functions/_lib/constants.ts](../cloudflare/functions/_lib/constants.ts) (`RULE_SOURCES`) and
are all overridable via env, keeping configuration external.
