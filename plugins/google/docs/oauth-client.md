---
title: Connecting to Google APIs
order: 0
---

# Connecting to Google APIs

Use the Google plugin for an API that needs its own host, permissions and scopes. An administrator creates profiles and each connection owner chooses one. Each profile allows one HTTPS host under `googleapis.com`, the chosen path and its descendants. No profiles means no access.

## Set up an OAuth client

Enable the API you need in your Google Cloud project. Configure the consent screen and add test users if required. Create a web application OAuth client and register this exact redirect URI.

```text
{{callbackUrl}}
```

For a managed application, enter the client ID and secret in **Plugins → Google → Settings**. Connection owners may instead select the personal OAuth option and enter their own client details. Keep secrets out of the profile list.

## Approve API profiles

In **Approved API profiles**, enter a JSON array. For example, this profile allows GET requests to the Drive v3 API.

```json
[
  {
    "kind": "oauth",
    "origin": "https://www.googleapis.com",
    "path": "/drive/v3",
    "methods": ["GET"],
    "scopes": ["https://www.googleapis.com/auth/drive.readonly"]
  }
]
```

Choose the smallest set of methods and scopes required. A path of `/` includes every path on that host. Queries are permitted. Wildcards, custom ports and local addresses are blocked. To use several API hosts, create separate profiles and connections. An optional `reference` object accepts a public HTTPS `url` without query parameters and a `format` of `json`, `yaml` or `redoc`. Switchboard retrieves it without sending credentials.

To allow a delegated Google Workspace connection, use `"kind": "service-account"` in the profile. A Workspace administrator must authorize the service account for the selected scopes. The owner chooses the service account profile, enters the user to act as and supplies the JSON key through the secret field. Switchboard stores the key encrypted and signs assertions locally.

## Connect and test

In **Connections**, choose Google APIs and select the profile and authentication method you need. OAuth adds `openid` for account verification. Sign-in opens accounts.google.com in the browser. The host checks identity at openidconnect.googleapis.com and exchanges authorization codes, refresh tokens or signed assertions at oauth2.googleapis.com. OAuth sign-in requires the exact approved scopes.

For the sample profile, try `GET /drive/v3/files`. With activity previews enabled, only the top-level `kind` field, up to 32 UTF-8 bytes, is eligible on a successful query-free OAuth GET to `https://www.googleapis.com/drive/v3/files`.

## Upgrades and troubleshooting

Back up Switchboard before updating. Update the individual Google services before removing the old shared helper. Each isolated service has its own application settings. The previous application can be recovered during a reviewed offline migration when the installed package and encrypted source archive match.

An administrator can retain eligible existing connections by configuring an approved profile with the original scopes and any original reference URL, then performing the offline conversion. If the original connection covered multiple hosts, choose one approved destination for the conversion and create new connections for the others. Configure each relevant API separately. Changing a profile or the managed client ID can require a new connection.

If sign-in fails, check the exact redirect URI, test user access, enabled APIs and previously granted scopes. For delegated access, verify the client ID, subject, delegated scopes and token endpoint. Avoid revoking shared authorizations while another connection still depends on them.
