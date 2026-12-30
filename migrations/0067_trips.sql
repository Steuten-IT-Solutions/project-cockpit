-- Business trips with the owner's private car (page "Fahrten"): each counts with the flat rate per
-- kilometre as an expense in the Anlage EÜR (line "privateCar"), and the same amount as a deposit.
-- metres: the whole distance driven, there and back. rate_cents: the rate per kilometre of the
-- day, kept with the trip so that a later change of the rate does not alter earlier years.
CREATE TABLE trips (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    trip_on DATE NOT NULL,
    customer_id INT UNSIGNED NULL,
    destination VARCHAR(150) NOT NULL,
    purpose VARCHAR(200) NOT NULL,
    metres INT UNSIGNED NOT NULL,
    rate_cents SMALLINT UNSIGNED NOT NULL,
    created_by INT UNSIGNED NULL,
    created_at DATETIME NOT NULL,
    updated_at DATETIME NOT NULL,
    KEY trips_day (trip_on),
    KEY trips_customer (customer_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
