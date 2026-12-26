# Connect Gmail

Enable the Gmail API in your Google Cloud project. Register the callback URL shown by Switchboard on a web application OAuth client. Enter the client ID and secret in Gmail plugin settings or choose a personal application when connecting.

Review the plugin permissions, then open Connections and choose Gmail. Select the least access you need.

| Access | Allowed actions |
| --- | --- |
| Read only | Read messages, drafts, labels and profile information. |
| Read and send | Read and send messages or existing drafts through the API. |
| Modify | Read, send, organize and trash messages, manage drafts and labels. |
| Full | Use the account API, including permanent deletion. |

Switchboard opens accounts.google.com in the browser. The host exchanges codes and refresh tokens at oauth2.googleapis.com and checks the account at openidconnect.googleapis.com. It loads the public API description from api.apis.guru without sending credentials. If the returned scopes differ from the selected access, check the existing application grants before signing in again.

Use the signed-in mailbox under `https://gmail.googleapis.com/gmail/v1/users/me`. For example, try `GET /gmail/v1/users/me/profile`. Other hosts and user paths are blocked. The Modify profile has an explicit list of write paths. Use the permission review to check individual routes. When activity previews are enabled, only the top-level `type` field of a successful, query-free `GET /gmail/v1/users/me/labels/INBOX` is eligible, up to 32 UTF-8 bytes.

## Upgrading from a previous installation

Back up Switchboard before updating. An administrator can migrate eligible existing connections offline, including shared sign-ins with a matching account, OAuth application, approved destinations and exact grants. Keep the previous Google application settings available until all connections have been checked. The conversion retains the existing OAuth grant and restricts calls to the selected Gmail access. New connections use independent sign-in.

If the administrator cannot verify the original binding, create a new connection and update saved calls. Leave shared credentials in place while other connections depend on them. Restart paginated lists after upgrading. Old cursors use a different key.
