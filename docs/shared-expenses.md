# Design: shared expenses with your partner ("She owes you $170")

## Context
You and your partner pay for each other's things. For example, you paid the $420 Kroger run that was for both of you, and she'll pay you back or cover something else later. Today the whole $420 counts as your spending, and nothing tracks who owes whom. The goal:
- **Your budget shows only your share**, whoever paid.
- **A running balance with her** shows who owes whom, however you settle: a Zelle, or her covering something else.

The decisions you made:
- **One person only.** A built-in "partner", set up in Settings.
- **Shared charges are 50/50 by default, and you can edit the split.**
- **"She paid" is a quick manual entry.** Your share counts as your spending.
- **Zelles settle up automatically, in both directions** (hers to you and yours to her). You can undo each one.
- **The balance shows as a card on Overview.** Tapping it opens the history.

Building this is an approved feature-freeze exception. Add it to the feature-freeze memory when work starts.

## Core idea: a "Shared" category that never counts as spending
Add a category **`Shared`** to `CATEGORIES` and `NON_SPEND` (`src/categories.js`). Every spending and income total already leaves out `NON_SPEND`, so no total query needs to change.

**The balance is `SUM(amount)` of the `Shared` rows since the start date.** Plaid's sign rule (positive = money out) makes the arithmetic work by itself:

| What happens | Shared row | Balance (+ = she owes you) |
|---|---|---|
| You pay $420 Kroger, 50/50 | her piece **+210** | +210 |
| She pays an $80 dinner, 50/50 | **−40** (you owe her your half) | +170 |
| Her Zelle to you, $170 | the Zelle **−170** becomes Shared | 0 |
| Your Zelle to her, $40 (when you owe her) | the Zelle **+40** becomes Shared | back toward 0 |

## Pieces
### 1. Partner settings (`src/db.js` settings, Settings page)
- Settings keys:
  - `partnerName`: the name the app shows, e.g. "Jane".
  - `partnerZelleNames`: the name(s) as they appear in Zelle descriptions, e.g. "JANE DOE", comma-separated. These are matched against `p2pOf(t).who` (`src/categories.js`) in any word order: both sides become a sorted set of lowercase words, so "CHHABRA JANE" matches "Jane Chhabra".
  - `partnerSince`: the start date. It only limits which Zelles settle up on their own; shared charges, "she paid" entries and Zelles you settle by hand count whatever their date.
- All of these live in the database, not the code, since the repo is public.
- A "Shared with partner" section in Settings, next to the existing label settings in `public/app.js`, holds the name, the Zelle name(s), the start date and a "Stop tracking" option.

### 2. Marking a charge as shared: reuse split (`src/split.js`)
- On a charge's sheet, a **"Shared with Jane"** button creates or edits a split. Her share becomes a piece with category `Shared`, 50% by default, editable as a dollar amount or % in the existing split editor (`splitEditor` in `public/app.js`). The rest stays in the charge's category as your share.
- If the charge is already split (say Groceries + Home), her piece is added to that split.
- In the split editor, `Shared` appears as "Jane's share" rather than a plain category.
- "Not shared" removes her piece, or unsplits if it was the only extra piece.
- Everything else comes for free from split: rows per piece, rescaling when Plaid changes the amount, pending → posted, refunds (a refunded parent's pieces drop out, so her share leaves the balance too), and labels.

### 3. "She paid" entries (`src/shared.js` new, `src/db.js`)
- Bank data never sees what she pays, so these are app-made rows on a **virtual account**:
  - `accounts` row `account_id='partner'`, `type='depository'`, `subtype='partner'`, `name='Paid by <partnerName>'`, `current=NULL`, `item_id=NULL`.
  - It's created when the partner is set up, so `SPEND_WHERE` and the Activity joins work unchanged.
  - The Accounts page, account filters, `netWorth` (null `current` already counts as 0) and the card advisor must skip `subtype='partner'`. Check each place that reads `accounts`; `grep "FROM accounts"` lists them.
- **Form fields:** amount she paid, what it was for (merchant/note), category, date (default today) and split (50/50 default, editable).
- **The form writes two rows**, ids `shared-<uuid>-me` and `shared-<uuid>-her`, linked by a new column `shared_entry`:
  - **+your share** in the chosen category, which counts as your spending.
  - **−your share** in `Shared`, meaning you owe her.
- Activity shows only the "your share" row, as "<note> · paid by Jane". The Shared row only shows in the history.
- Edit and delete work from the history.
- Pending sync, pairing (`pairTransactions`, `src/sync.js`) and label auto-tagging must ignore `account_id='partner'` rows. Labels can still be added to them by hand.

### 4. Automatic settle-up (`src/sync.js` insert path, `src/shared.js`)
- After `categorize` on insert: if a partner is set up, `t.date >= partnerSince`, the row isn't `user_category`, and `p2pOf(t)?.who` matches one of `partnerZelleNames` (case-insensitive), set the category to `Shared`. This works in both directions.
- When the partner settings are saved, run a one-time backfill that applies the same rule to existing rows from `partnerSince` on, skipping `user_category=1` rows.
- **Undo** on a settled Zelle's sheet ("Not a settle-up") uses the normal category change. That sets `user_category=1`, so the rule never touches it again. "Settle up with Jane" on any Zelle's sheet (not just name matches) undoes that, again with `user_category=1`.
- Plain `Shared` is only for Zelles: the API refuses it on a whole charge ("Use Shared with Jane"), and the category grid hides it there. An entry's "your share" row only takes spending categories.
- A Zelle that is a Shared settlement can't also "Pays back…" a charge. Hide the button for it.

### 5. Balance and history (`GET /api/shared`, Overview card, `/shared` view)
- **`GET /api/shared`** returns `{ name, since, balance, items }`:
  - `balance` is `SUM(amount)` of `category='Shared'` rows: auto-settled Zelles from `since` on, everything else whatever its date. The partial index `tx_shared` keeps the read to Shared rows.
  - `items` is the latest 100 rows of: her pieces of shared charges (with the parent charge's merchant), "she paid" entries, and settlement Zelles. Each item has date, description, kind (shared charge / she paid / settle-up) and amount.
- **Overview** (`GET /api/overview` adds `shared: { name, balance }` when a partner is set up) shows a small card: "Jane owes you $170", "You owe Jane $40" or "All square".
- **`/shared` view** (URL route in `public/app.js`) shows the balance at the top, a **"Jane paid…"** button that opens the form from step 3, and the history list. Tapping a row opens that transaction's sheet.

### 6. API (`src/index.js` `route()`)
- `GET /api/shared`
- `POST /api/shared/entries`, `PATCH /api/shared/entries/:id`, `DELETE /api/shared/entries/:id`
- `PUT /api/settings` already exists. Extend it for the partner keys, and have it create the virtual account and run the backfill.
- "Shared with Jane" uses the existing `PUT /api/transactions/:id/split`, with a `{ category: 'Shared', pct: 50 }` piece.
- Validation: amounts above 0, a split between 0 and 100%, a real date, and a partner must be set up. Errors come back as 400s through `err.status`.

## Files
- **New:** `src/shared.js` (settle-up rule, backfill, entries, balance and history).
- **Changed:**
  - `src/categories.js`: the `Shared` category in `CATEGORIES` and `NON_SPEND`, and a color in the app's `CAT_COLORS`.
  - `src/db.js`: the `shared_entry` column through `MIGRATIONS`, and the settings keys.
  - `src/sync.js`: the settle rule after `categorize`; skip `partner` rows in pairing.
  - `src/labels.js`: skip `partner` rows when auto-tagging.
  - `src/insights.js`: `shared` on overview.
  - `src/index.js`: the routes.
  - `public/app.js`:
    - Settings section, Overview card and `/shared` view
    - "Shared with Jane" on the sheet, and the split editor label
    - hide the virtual account from Accounts and filters
  - `public/style.css`.
  - Cache bump in `sw.js` and `index.html`.
  - CLAUDE.md: an architecture line and a domain rule.
  - README: a short line under "What it does".
- **Reuse:**
  - `planSplit`, `splitStatements`, `followSplits` (`src/split.js`)
  - `p2pOf`, `categorize` (`src/categories.js`)
  - `getSettings` (`src/db.js`)
  - `openSheet`, `api`, `toast` and the split editor (`public/app.js`)

## Edge cases
- **Changing `partnerSince` or the Zelle names:** re-run the backfill for rows that aren't `user_category`, and move earlier auto-settled rows back to their normal category (rerun `categorize`).
- **Stop tracking:** clears the settings and puts auto-settled Zelles back to their normal category. Shared pieces and "she paid" entries stay until you remove them, so nothing silently changes your totals. The virtual account is hidden.
- **A charge split with her that she then refunds through the merchant:** the refund pair drops out, and her piece with it, through `NOT_REFUNDED` and the split-parent check.
- **D1 reads:** the balance query reads only Shared rows through the partial index `tx_shared`, and the history is capped at 100 rows. Check both with EXPLAIN QUERY PLAN.

## Verification (staging first; production only on your say-so)
1. Deploy to `margin-staging`. Set the partner (name, the Zelle name of a sender who appears in staging data, a start date).
2. **Backfill:** her Zelles after the start date turn into `Shared`, the Overview card shows the balance, and December's Zelle & Venmo total drops by those amounts.
3. **Shared Kroger:** mark the $420 Kroger run as shared 50/50. Groceries drops by $210, the balance goes up by $210, and the Activity rows show your piece and her piece.
4. **She paid:** add "Jane paid $80 dinner, 50/50". Dining goes up by $40, the balance goes down by $40, and Activity shows one "paid by Jane" row.
5. **Undo:** "Not a settle-up" on a Zelle puts it back in Zelle & Venmo and stays that way after the backfill re-runs.
6. **Hidden account:** the virtual account doesn't appear on Accounts, in the account filters, in net worth or in Which card?.
7. **Screens:** headless Chromium at 390px for the Settings section, Overview card, `/shared` view, "Jane paid…" form and the sheet button, with no page errors.
8. Clean up the staging test data, or refresh staging afterwards with `scripts/refresh-staging.sh`.
