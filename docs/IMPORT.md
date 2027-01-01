# Bring a workspace over from another AFFiNE

There are two ways. Both need an account on the new server first.

## Whole workspace (recommended)

Needs AFFiNE's **desktop app**: only it can write and read a `.affine` file.

1. In the desktop app, sign in to the **old** AFFiNE and open the workspace.
2. Settings → the workspace → **Storage** → **Full Backup**. For a synced workspace
   the first click downloads everything; click **Full Backup** again to save the
   file. Do not use **Quick Export**: it may leave documents or attachments out.
   (In a team workspace only the owner sees this.)
3. Open the workspace list → **Import workspace** and choose the `.affine` file. It
   becomes a new workspace on this PC.
4. In the workspace list, choose **Add Server**, enter `https://YOUR-DOMAIN` and sign in.
5. Open the imported workspace → Settings → **Storage** → **Enable AFFiNE Sync**, and
   choose **your** server, not AFFiNE Cloud.
6. Wait for it to finish, then open it in the browser and check some documents with
   pictures. **Keep the `.affine` file:** step 5 deletes the copy on the PC once the
   upload is done.

The desktop app and the server should be the same version (0.27.5). Uploads over
100 MB are refused.

## Single documents

Works in the browser too.

1. Old AFFiNE: document menu → **Export** → **Snapshot**. You get a `.zip`.
2. New workspace: sidebar → **Import** → **Snapshot**.

Imported documents get new ids, so links to documents outside the file break. Only
documents and their attachments come over: no folders, tags or properties. Markdown,
HTML, Notion, Obsidian and Word files can be imported in the same window, with some
loss of layout.

## What comes over

| Item                                                 | Whole workspace | Single document |
| ---------------------------------------------------- | --------------- | --------------- |
| Pages, whiteboards, boards, attachments              | yes             | yes             |
| Folders, tags, properties                            | yes             | no              |
| Favourites                                           | no              | no              |
| Members, roles, invitations                          | no              | no              |
| Who may open which document, public links            | no              | no              |
| Comments                                             | no              | no              |
| Version history                                      | no              | no              |
| AI chats, notifications, calendar and Slack settings | no              | no              |

The missing items live in the old server's database, not in the documents.

**Task boards need a second look.** A **Member** column stores the account ids of the
old server. On the new one those people are unknown, so invite everybody and assign
the cards again. "Created by" and "updated by" have the same problem.

## From one of our own servers to another

Do not use these steps. A [backup and restore](DEPLOY-EC2.md#real-restore) moves
everything, including members, comments and history.
