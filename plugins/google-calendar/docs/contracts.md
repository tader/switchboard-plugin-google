---
title: Shared Calendar contract
services: [google-calendar]
---

# Shared Calendar contract

Enable shared contracts on Switchboard to use Calendar v1 with an existing calendar connection.

Review the Calendar network permission before installing. Choose read-only
access to list calendars and read events. Choose full access only if you need to
create, edit or delete events. Switchboard sends the credentials to Google and
passes the approved operation response to the isolated adapter.

For upgrades, keep the previous Google application settings until your
administrator has reviewed the connection migration. If the application,
account or scopes cannot be verified, sign in again. Start a new list request
instead of reusing a cursor from the old adapter.

Capabilities require actual granted Calendar scopes and respect a read-only
connection binding. Calendar list results also report individual calendar write
access. Event snapshots expand recurring occurrences within an explicit time
window, preserve all-day exclusive ends and timezone information, and return
query-bound opaque page cursors. A final page has complete coverage of active
events in the requested window, not an unbounded deletion feed.

Create/update/delete return write receipts. Update/delete require the read ETag
and use `If-Match` to reject conflicting changes. Updates change only supplied
fields, preserving provider fields outside the common schema. Common creates do
not include attendees; requests use `sendUpdates=none`. This is not a promise that
a provider will suppress every email for edits to existing shared events. Recurrence
rule editing, attendees and reminders remain outside this common schema.

The collector is a bounded fallback: one calendar-list request checks access and
emits a connection-wide calendar invalidation. Consumers must reread affected
snapshots. It is not a native Google notification subscription or a precise delta
feed. Core activity leases, cooldowns, durable SSE replay and authentication pause
control when this fallback runs.

Provider documentation: [events list](https://developers.google.com/workspace/calendar/api/v3/reference/events/list),
[conditional modification](https://developers.google.com/workspace/calendar/api/guides/version-resources),
and [events patch](https://developers.google.com/workspace/calendar/api/v3/reference/events/patch).
