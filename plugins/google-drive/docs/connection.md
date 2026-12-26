# Connect Google Drive

1. Enable the Google Drive API in your Google Cloud project. Register the callback URL shown by Switchboard with a web application OAuth client.
2. In the plugin settings, enter the client ID and client secret. Use a dedicated client to keep approvals separate.
3. Create a connection, choose the narrowest access level and approve the requested account access. Read-only connections only support GET.

Switchboard opens accounts.google.com and exchanges codes and refresh tokens at oauth2.googleapis.com. It checks your account at openidconnect.googleapis.com and loads the public API description from api.apis.guru without credentials. Account API requests are limited to https://www.googleapis.com/drive/v3 and its descendants.

Use paths relative to /drive/v3, such as /files. The separate upload endpoint and alternate content hosts are unavailable. Choose drive.file for access to specific files where supported.

After upgrading, enter these settings again and replace your connections in saved calls. Shared credentials, service accounts and Activity previews are unavailable in this isolated version. If the returned permissions differ from your selection, review the client and its existing grants before signing in again.
