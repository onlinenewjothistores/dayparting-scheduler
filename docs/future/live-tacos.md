# Future enhancement: live TACOS

Status: **built and server deployed on 2 January 2027** (SQL 015, `_shared/salesSync.ts`, Settings → Seller Central key).
SQL 015 applied, `settings` and `scheduler` deployed. Still needed: website upload, then save the keys.

## Today

TACOS needs total sales (ads and normal orders). They come from the Business Report
"Detail Page Sales and Traffic by Child Item", uploaded by hand on the Campaigns or Products tab.

## Goal

Total sales fetched from Amazon automatically, about once an hour, so TACOS shows for Today,
Yesterday and 14 days without uploading. Per campaign it stays a share of store sales.

## Needed first (done by the account owner)

1. Professional seller account, signed in as the main account owner.
2. Developer profile as a private developer (own business only), approved by Amazon.
3. The role for sales figures. "Inventory and Order Tracking" (Amazon's roles FAQ lists
   `getOrderMetrics` under it).
4. An app authorized for your own store, giving a Client ID, Client Secret and Refresh Token.
   Do this for each store.

Never send these keys in chat or put them in this repository. They are to be typed into the app and
kept in Supabase Vault, like the Ads keys.

## Then build

- Fetch total sales with the SP-API Sales API (`getOrderMetrics`), by day and by ASIN.
- A new table for the figures, per store (show the SQL before applying it).
- Keep the report upload as a fallback.

## Check before starting

- SP-API fees: announced for 2026, then cancelled; own-business apps were never charged.
- Rate limits for asking figures per ASIN.
- India marketplace rules for private developers.

## Links

- https://developer-docs.amazon.com/sp-api/docs/sales-api
- https://developer-docs.amazon.com/sp-api/docs/roles-faq
