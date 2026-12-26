# Google

Google sign-in for Google APIs. Other plugins build services such as Gmail on top of it.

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

For isolated Docs, Drive or Sheets, install just the individual plugin on Switchboard 0.26.0 or later. Each uses its own OAuth client settings and connection. Other plugins in this repository still require separate review.

## Existing installations

When upgrading Docs, Drive or Sheets, register the Switchboard callback URL with your web client and save the client ID and secret in each plugin. Create replacement connections and update saved calls. Review any existing shared credentials before revoking them, as other connections may still use them.

## Setup guides

- [oauth-client](plugins/google/docs/oauth-client.md)

## Development

Use Node.js 24 or newer. Run `npm ci` and `npm run check`. The plugin folder includes local type declarations, so development does not require a Switchboard checkout. Type imports are erased at runtime; shared helpers are provided by `ctx.require()` and the manifest declares compatible versions.

Keep `plugin.json` and `package.json` versions in sync. Commit version changes before tagging a release; `gh release create` does not bump versions. Switchboard follows the branch, tag or commit selected during installation.

## Releases

Release-please opens version and changelog pull requests from Conventional Commits. Merge the release PR to publish its tag and GitHub release. Plugin manifests are updated with their package versions. Family repositories maintain an independent version for each plugin.

## Reusable OAuth credentials

The isolated Docs, Drive and Sheets plugins require independent OAuth sign-in. Choose a separate access level when creating each connection. Read-only connections support GET. For file operations use a Drive connection. These plugins do not capture Activity response previews.

## Activity response previews

Switchboard 0.17.0 can retain one top-level string (up to 32 UTF-8 bytes)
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
