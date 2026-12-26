# Shared Email v1

Gmail implements the optional shared Email contract alongside its existing HTTP
API. Common operation names and schemas match Switchboard Email v1. No new scopes or cloud subscriptions are created automatically.

The fifteen operations cover collections, messages, read/flag state, label moves,
trash, send/reply/forward, and draft list/get/create/update/delete/send. Discovery
uses effective granted scopes together with the configured access profile;
read-only bindings never advertise writes even when the credential grant is broader.
Unsupported atomic `ifVersion` preconditions are explicitly rejected. Gmail history
IDs are observation versions, not conditional-write tokens.

Collections are labels. Move adds the destination label and removes only the
explicit source label; unrelated labels stay. System state labels cannot be move
destinations; read/flag and trash have separate operations.

Gmail has no archive label, so the directory adds one writable collection
`{id:"ARCHIVE", kind:"label", role:"archive"}`. A message belongs to it when it has
none of INBOX, SPAM, TRASH and DRAFT (Gmail's "not in Inbox"; your own sent mail is
included), and its `collectionIds` then list `ARCHIVE`. Listing `ARCHIVE` searches
`-in:inbox -in:spam -in:trash -in:drafts` and drops messages whose labels changed
meanwhile (`snapshot_changed`). Move to `ARCHIVE` removes only INBOX and keeps every
other label; its source may be omitted or `INBOX`. Move from `ARCHIVE` adds INBOX or
SPAM and removes nothing. Other combinations, and archiving a spam, trash or draft
message, are rejected before any write; unarchiving a message that is not archived
is a conflict. Gmail system label IDs are fixed and user labels are `Label_*`, so
the ID names no real label; if the account ever reports a label `ARCHIVE`, that
label is used as-is and no synthetic collection is added. Label directories are
snapshots; message/draft pages state whether all accessible pages are included.
Signed cursors bind the connection, account and query. The key stays in private storage for that connection and survives restart. Start a new list after restoring a backup. They
cannot be edited to select another query. Collection and message reads do not mark
messages read. The default all-message scope includes spam/trash.

Message projections decode encoded headers and declared text charsets. Ordinary
attachments remain provider references while textual body parts stored separately
are fetched as needed. Missing/encrypted bodies are explicitly unavailable, never
empty-success text. Treat returned HTML as untrusted; sanitize it in the consumer.

New mail and replies/forwards are MIME encoded. Replies retain native thread and
RFC reply headers, default to sender-only and never inherit Bcc recipients.
Forwarding retains original attachments and inline image IDs, quoting the source
body without copying its Bcc header. Draft edits preserve unspecified fields,
existing attachments, sender alias, Reply-To and threading; supplied empty fields
clear their respective values. Signed/encrypted draft edits are rejected before a
write. Raw MIME edit/forward parsing is bounded at 16 MiB, 1,000 parts and 32 nesting
levels; unsupported content fails explicitly. No attachment upload API is advertised.

All writes require the core's durable idempotency key. There is one provider write
per operation after preflight reads. An explicit HTTP 429 can allow up to three
retries with the same write. Transport errors and ambiguous failures do not
trigger a retry. The core stores intent before dispatch and
never automatically resends after an accepted or uncertain result. A send receipt records API
acceptance, not recipient delivery. Provider bodies and MIME are absent from common
receipts, change events and audit entries.

Reconciliation makes an authenticated profile request and emits broad metadata
invalidation. This is polling, not native Gmail push. The core bounds work by client
activity and pauses on terminal authentication. Resource-specific 403 responses
stay permission errors and do not pause the whole account.

The isolated worker can read the operation-specific results approved at
installation, including message contents and attachments. Tokens stay in
Switchboard. Contract work is bounded to 30 seconds, 256 calls, 25 MiB per
message and 64 MiB total transfer. Reduce the page size for large mailboxes.

## API references

- [Gmail message sending](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages/send)
- [Draft replacement semantics](https://developers.google.com/workspace/gmail/api/guides/drafts)
- [Thread reply requirements](https://developers.google.com/workspace/gmail/api/guides/threads)
- [Label modifications](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages/modify)
