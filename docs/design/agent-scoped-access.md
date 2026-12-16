# People and agent-scoped access

Status: the first slice is built (people, member devices, the messenger). The user guide is docs/WHO-CAN-TALK.md#people; the member allowlist is src/lib/access/member-policy.ts.

### 2.3 Why person sessions are kept apart from `sessions`

An older daemon (after a rollback, or a second install that shares the folder) must never give a
member more than they have now. Looking at what an older daemon does with each way of storing it:

| Stored as | What an older daemon does | Result |
| --- | --- | --- |
| `sessions[key].scope = 'member'` | `looksLikeState` rejects an unknown scope, so the whole file counts as damaged | The owner is locked out too. Rejected. |
| `sessions[key]` with no scope | `sessionScope()` reads a device session with no scope as **Full** | A leak. Rejected. |
| `sessions[key].scope = 'chat'` plus `personId` | Chat only for every agent | A leak. Rejected. |
| **`personSessions[key]`** | Unknown top-level keys are kept and ignored, so the cookie matches no session | **The device is signed out.** Chosen. |

The same reasoning applies to the device request: a request approved for a person is stored
with the status `approved-member`, not `approved`. An older `device-requests.ts` drops a record
with an unknown status, so the device has to ask again. It never collects a default
(No Terminal) session.

## 11. Later slices

Not built yet; listed so the first slice does not paint them into a corner.

1. **Person-to-person messages.** Direct threads between two people on this computer. Needs a
   thread record with members (the prefix rule cannot express two people).
2. **Group threads** with several people and agents. Replaces the prefix rule with a thread
   membership record (`threads/<id>.members.json`) checked the same way in the gate; the prefix
   stays as the shape of a person's private threads.
3. **Linking chat-app ids** (`PersonRecord.links`): a message arriving from a linked chat-app
   account carries that person's `person_id`, and the owner manages the channel allowlist from the
   person instead of per agent.
4. **Per-person canvas and Live talk** for members.
5. **Agents on other computers** for a member: the relayed call carries the person, qualified with
   the computer that vouches for it (as `device_id` is), and the far computer has its own people.
6. **More roles** between member and owner, if they turn out to be needed.
