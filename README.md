# Google

Upgrade Switchboard to 0.29.0 or later before installing this release. Back up your data and review access before migrating existing connections.

Install each service independently. Switchboard manages sign-in and keeps the credentials outside the isolated workers.

Maintained independently from [Switchboard](https://github.com/tader/switchboard).

## Installation

Open **Plugins → Community** to install individual plugins. Alternatively install `tader/switchboard-plugin-google` without a path to install the whole family, or specify one of these paths:

| Plugin | Path |
| --- | --- |
| Google | `plugins/google` |
| Gmail | `plugins/gmail` |
| Google Calendar | `plugins/google-calendar` |
| Google Drive | `plugins/google-drive` |
| Google Docs | `plugins/google-docs` |
| Google Sheets | `plugins/google-sheets` |
| Google Keep | `plugins/google-keep` |

Choose the individual service you need. Google APIs supports administrator-approved profiles. Gmail and Calendar use their own OAuth settings and scoped connections. Keep uses delegated service accounts.

## Existing installations

Before updating, back up the data directory and encryption key and review the current source, grant and account for each connection. Keep the existing Google application until dependent services have migrated. The offline host migration can preserve compatible connections with verified source records, including a reviewed shared credential or the most recent archived client settings. Check the original and new package commits independently. Never use fixture policies or a client from another source.

If the previous version did not record the migration information, retain your backup. Configure the application and sign in again if required. Verify saved calls before retiring any old connection. Other connections may still use the same credentials.

## Setup guides

- [Google API profiles](plugins/google/docs/oauth-client.md)
- [Gmail](plugins/gmail/docs/connection.md)
- [Calendar](plugins/google-calendar/docs/contracts.md)

## Development

Use Node.js 24 and run `npm ci`, `npm run check` and `npm test`. For offline integration tests, fetch the historical release tags and point `SWITCHBOARD_CORE` and `SWITCHBOARD_ROOT` at a compatible checkout with its dependencies installed. Run `npm run integration:email` and `npm run test:isolated`. Tests use synthetic accounts.

## Releases

Release-please opens version and changelog pull requests from Conventional Commits. Merge the release PR to publish its tag and GitHub release. Plugin manifests are updated with their package versions. Family repositories maintain an independent version for each plugin.

## Reusable OAuth credentials

The isolated Docs, Drive and Sheets plugins require independent OAuth sign-in. Choose a separate access level when creating each connection. Read-only connections support GET. For file operations use a Drive connection. These plugins do not capture Activity response previews.

## Activity response previews

Switchboard can retain one top-level string (up to 32 UTF-8 bytes)
from the following exact, query-free HTTPS GET requests on a Google OAuth
connection, subject to the server's activity preview retention setting.

| Service | URL | Field |
| --- | --- | --- |
| Gmail | `https://gmail.googleapis.com/gmail/v1/users/me/labels/INBOX` | `type` |
| Google Calendar | `https://www.googleapis.com/calendar/v3/colors` | `updated` |
| Google APIs | `https://www.googleapis.com/drive/v3/files` | `kind`, when present |

Drive calls still require existing Drive permissions. With Google APIs, choose
a suitable Drive scope. Drive file lists, pagination tokens, document and spreadsheet
contents, Google Keep responses, and delegated service-account calls are outside
preview coverage.

Response shapes follow Google's [Gmail label][label], [Calendar colors][colors],
and [Drive file list][files] references.

[label]: https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.labels
[colors]: https://developers.google.com/workspace/calendar/api/v3/reference/colors
[files]: https://developers.google.com/workspace/drive/api/reference/rest/v3/files/list

To exercise the installed plugin declarations and encrypted activity preview
storage with synthetic provider responses, install dependencies in a Switchboard
`v0.17.0` checkout, then run with Node 24:

```sh
SWITCHBOARD_ROOT=/path/to/switchboard node scripts/output-preview-integration.ts
```
