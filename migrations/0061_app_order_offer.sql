-- What a club orders on the website: app (only the club app), website (only the club website) or
-- both (the bundle), see APP_OFFERS in app/shared/lib/appOrders.ts. Orders from before this
-- choice were all for the app.
ALTER TABLE app_orders ADD COLUMN offer VARCHAR(10) NOT NULL DEFAULT 'app' AFTER language;
