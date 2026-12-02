<?php

declare(strict_types=1);

namespace Cockpit\Status;

/**
 * Validates one status report of a company app and maps it to a database row.
 *
 * The payload is built by packages/core/src/Update/StatusReporter.php in
 * Steuten-IT-Solutions/Kompanie-App-Template (format 1). Reports are not signed, so
 * anything may arrive: only known fields with expected shapes are kept, everything
 * else is dropped.
 *
 * @phpstan-type StatusRow array{
 *     kompanie: string, variant: string, version: string, php: string, db_driver: string,
 *     update_ok: ?int, update_at: ?string, update_to: ?string, update_check_ok: int,
 *     gallery_ok: ?int, gallery_at: ?string, sent_at: ?string
 * }
 * @phpstan-type Format2 array{
 *     kompanie: string, variant: string, version: string, php: string, db_driver: string,
 *     update_ok: ?int, update_at: ?string, update_to: ?string, update_check_ok: int,
 *     gallery_ok: ?int, gallery_at: ?string, sent_at: ?string,
 *     installation: string, kind: string, event: ?string, checks: array<string, string>,
 *     errors: array<string, int>, details: array<string, array<string, int>>, detail: ?string,
 *     cron_kind: string, cron_last: ?string, features: list<string>, maintenance: int, sent: int, nonce: string, key: ?string,
 *     usage: Usage|null
 * }
 * @phpstan-type Usage array{users: int, d1: int, d7: int, d30: int, areas: array<string, int>}
 */
final class StatusReport
{
    /** Traffic-light levels of a check. */
    public const LEVELS = ['ok', 'warn', 'error', 'off'];
    /** How background tasks are triggered: real cron, page views only, or WP-Cron. */
    public const CRON_KINDS = ['real', 'pseudo', 'wp'];
    /** Error and event codes (fixed codes, never texts). */
    private const CODE = '/^[A-Z0-9_]{1,40}$/D';
    private const MAX_CHECKS = 20;
    private const MAX_ERRORS = 30;
    /**
     * Causes of an error code (Kompanie-App-Template Telemetry\Detail): fixed parts and patterns, never texts.
     * The app sends at most 10 per code and hour (more count as "other"), so 24 hours may hold more.
     */
    private const CAUSE = '/^[a-z][a-z0-9_]{0,63}$/D';
    private const MAX_CAUSES = 60;
    /** Areas (features) an installation may report; the app adds areas over time. */
    private const MAX_FEATURES = 30;
    /**
     * Keys of features and usage areas. Underscores are allowed because the apps name some areas that way
     * (e.g. "work_duties" since Kompanie-App 0.14.0.9); with [a-z] only, such a heartbeat was refused.
     */
    private const AREA_KEY = '/^[a-z][a-z0-9_]{0,31}$/D';
    /** Size of installations.features (comma-separated keys). */
    private const FEATURES_LENGTH = 600;
    private const VERSION = '/^\d{1,4}(\.\d{1,6}){2,3}$/D';
    /** Format 3 usage figures (Kompanie-App-Template#175): highest number of accounts and of people per area. */
    private const MAX_USERS = 100000;

    /** Earliest timestamp taken from a report (2020-01-01); older values are dropped. */
    private const MIN_TIMESTAMP = 1577836800;
    /** Clock skew tolerated for timestamps in the future. */
    private const MAX_SKEW = 86400;

    /**
     * @return StatusRow|null null if the report is not a valid report of the organisation
     */
    public static function fromPayload(mixed $in, string $org, int $now): ?array
    {
        if (!is_array($in) || ($in['format'] ?? null) !== 1) {
            return null;
        }
        $kompanie = $in['kompanie'] ?? null;
        $version = $in['version'] ?? null;
        $variant = $in['variant'] ?? null;
        if (!is_string($kompanie) || !preg_match('~^' . preg_quote($org, '~') . '/[A-Za-z0-9_.-]{1,100}$~D', $kompanie)
            || !is_string($version) || !preg_match(self::VERSION, $version)
            || !in_array($variant, ['wordpress', 'standalone'], true)) {
            return null;
        }

        $php = $in['php'] ?? null;
        $database = $in['database'] ?? null;
        $update = is_array($in['update'] ?? null) ? $in['update'] : null;
        $gallery = is_array($in['gallery'] ?? null) ? $in['gallery'] : null;
        $updateTo = $update['to'] ?? null;

        return [
            'kompanie' => $kompanie,
            'variant' => $variant,
            'version' => $version,
            'php' => is_string($php) && preg_match('/^\d{1,2}\.\d{1,2}$/D', $php) ? $php : '?',
            'db_driver' => in_array($database, ['mysql', 'sqlite'], true) ? $database : '?',
            'update_ok' => $update === null ? null : (int)(($update['ok'] ?? false) === true),
            'update_at' => $update === null ? null : self::time($update['at'] ?? null, $now),
            'update_to' => is_string($updateTo) && preg_match('/^[0-9.]{1,30}$/D', $updateTo) ? $updateTo : null,
            'update_check_ok' => (int)(($in['updateCheckOk'] ?? false) === true),
            'gallery_ok' => $gallery === null ? null : (int)(($gallery['ok'] ?? false) === true),
            'gallery_at' => $gallery === null ? null : self::time($gallery['at'] ?? null, $now),
            'sent_at' => self::time($in['sent'] ?? null, $now),
        ];
    }

    /**
     * Reads a format 2 or 3 report (Kompanie-App-Template docs/STATUSMELDUNGEN.md). Format 3 is format 2 with
     * the usage figures "usage" in a heartbeat. Only the fields that identify and protect a report are required
     * (company, installation, kind, sent, nonce, key, the code of an event). Everything else is optional and
     * taken as far as it can be read: an unreadable field or entry is dropped, never the whole report, because
     * app versions differ and a new shape must not silence an installation. Only whitelisted shapes are kept,
     * so texts still never get in. Signature, replay window and nonce are checked by the Receiver.
     *
     * @return Format2|null null if the report cannot be attributed to an installation of the organisation
     */
    public static function fromFormat2(mixed $in, string $org, int $now): ?array
    {
        if (!is_array($in) || !in_array($in['format'] ?? null, [2, 3], true)) {
            return null;
        }
        $kompanie = $in['kompanie'] ?? null;
        $installation = $in['installation'] ?? null;
        $nonce = $in['nonce'] ?? null;
        $kind = $in['kind'] ?? null;
        $sent = $in['sent'] ?? null;
        if (!is_string($kompanie) || !preg_match('~^' . preg_quote($org, '~') . '/[A-Za-z0-9_.-]{1,100}$~D', $kompanie)
            || !is_string($installation) || !preg_match('/^[0-9a-f]{32}$/D', $installation)
            || !is_string($nonce) || !preg_match('/^[0-9a-f]{16}$/D', $nonce)
            || !in_array($kind, ['heartbeat', 'event'], true) || !is_int($sent)) {
            return null;
        }
        // The secret of a new installation: a malformed one could not check any later signature.
        $key = $in['key'] ?? null;
        if ($key !== null && (!is_string($key) || !preg_match('/^[0-9a-f]{64}$/D', $key))) {
            return null;
        }
        // An event without a readable code says nothing.
        $event = null;
        if ($kind === 'event') {
            $event = $in['event'] ?? null;
            if (!is_string($event) || !preg_match(self::CODE, $event)) {
                return null;
            }
        }
        // Fields shared with format 1, but unknown values become "?" instead of refusing the report.
        $version = $in['version'] ?? null;
        $variant = $in['variant'] ?? null;
        $versionOk = is_string($version) && preg_match(self::VERSION, $version) === 1;
        $base = self::fromPayload([
            'format' => 1,
            'version' => $versionOk ? $version : '0.0.0',
            'variant' => in_array($variant, ['wordpress', 'standalone'], true) ? $variant : 'standalone',
        ] + $in, $org, $now);
        if ($base === null) {
            return null;
        }
        $base['version'] = $versionOk ? $version : '?';
        $base['variant'] = is_string($variant) && preg_match('/^[a-z]{1,20}$/D', $variant) ? $variant : '?';
        // Cause of the event, only if the app knows one; a heartbeat has none.
        $detail = $in['detail'] ?? null;
        $detail = $kind === 'event' && is_string($detail) && preg_match(self::CAUSE, $detail) ? $detail : null;
        // Usage figures only in a heartbeat; missing or unreadable means none, not zero.
        $usage = $kind === 'heartbeat' && isset($in['usage']) ? self::usage($in['usage']) : null;
        $cron = is_array($in['cron'] ?? null) ? $in['cron'] : [];
        $cronKind = $cron['kind'] ?? null;

        return $base + [
            'installation' => $installation,
            'kind' => $kind,
            'event' => $event,
            'checks' => self::checks($in['checks'] ?? null),
            'errors' => self::errors($in['errors'] ?? null),
            'details' => self::details($in['details'] ?? null),
            'detail' => $detail,
            // Unknown kinds of a later app version are kept as they are (shown by their name).
            'cron_kind' => is_string($cronKind) && preg_match('/^[a-z]{1,10}$/D', $cronKind) ? $cronKind : '?',
            'cron_last' => self::time($cron['last'] ?? null, $now),
            'features' => self::features($in['features'] ?? null),
            // Maintenance mode (Kompanie-App-Template#42): true only, the reason is never sent.
            'maintenance' => (int)(($in['maintenance'] ?? false) === true),
            'sent' => $sent,
            'nonce' => $nonce,
            'key' => $key,
            'usage' => $usage,
        ];
    }

    /**
     * Usage figures of a heartbeat: accounts, active accounts in the last 1, 7 and 30 days and people per
     * area in the last 30 days. Unknown keys and unreadable areas are dropped; null if the figures cannot
     * be read or contradict each other.
     *
     * @return Usage|null
     */
    private static function usage(mixed $value): ?array
    {
        if (!is_array($value)) {
            return null;
        }
        $active = is_array($value['active'] ?? null) ? $value['active'] : [];
        $users = self::count($value['users'] ?? null);
        $d1 = self::count($active['d1'] ?? null);
        $d7 = self::count($active['d7'] ?? null);
        $d30 = self::count($active['d30'] ?? null);
        if ($users === null || $d1 === null || $d7 === null || $d30 === null || $d1 > $d7 || $d7 > $d30 || $d30 > $users) {
            return null;
        }
        $areas = [];
        // "app" and "login" come on top of the areas of "features".
        foreach (self::entries($value['areas'] ?? null, self::MAX_FEATURES + 2) as $area => $people) {
            $people = self::count($people);
            if (is_string($area) && preg_match(self::AREA_KEY, $area) && $people !== null) {
                $areas[$area] = $people;
            }
        }

        return ['users' => $users, 'd1' => $d1, 'd7' => $d7, 'd30' => $d30, 'areas' => $areas];
    }

    /**
     * Traffic lights: key → level, only simple keys and known levels.
     *
     * @return array<string, string>
     */
    private static function checks(mixed $value): array
    {
        $out = [];
        foreach (self::entries($value, self::MAX_CHECKS) as $key => $level) {
            if (is_string($key) && preg_match(self::AREA_KEY, $key) && is_string($level) && in_array($level, self::LEVELS, true)) {
                $out[$key] = $level;
            }
        }

        return $out;
    }

    /**
     * Error codes of the last 24 hours with their counts.
     *
     * @return array<string, int>
     */
    private static function errors(mixed $value): array
    {
        $out = [];
        foreach (self::entries($value, self::MAX_ERRORS) as $code => $count) {
            if (is_string($code) && preg_match(self::CODE, $code) && is_int($count) && $count > 0 && $count <= 1000000) {
                $out[$code] = $count;
            }
        }

        return $out;
    }

    /**
     * Causes per error code of the last 24 hours with their counts. A code without causes is dropped.
     *
     * @return array<string, array<string, int>>
     */
    private static function details(mixed $value): array
    {
        $out = [];
        foreach (self::entries($value, self::MAX_ERRORS) as $code => $causes) {
            if (!is_string($code) || !preg_match(self::CODE, $code)) {
                continue;
            }
            foreach (self::entries($causes, self::MAX_CAUSES) as $cause => $count) {
                if (is_string($cause) && preg_match(self::CAUSE, $cause) && is_int($count) && $count > 0 && $count <= 1000000) {
                    $out[$code][$cause] = $count;
                }
            }
        }

        return $out;
    }

    /**
     * Readable feature keys, as many as fit into the column (comma-separated, FEATURES_LENGTH).
     *
     * @return list<string>
     */
    private static function features(mixed $value): array
    {
        $out = [];
        $length = -1;
        $list = is_array($value) && array_is_list($value) ? array_slice($value, 0, self::MAX_FEATURES) : [];
        foreach ($list as $feature) {
            if (!is_string($feature) || !preg_match(self::AREA_KEY, $feature) || in_array($feature, $out, true)) {
                continue;
            }
            if ($length + 1 + strlen($feature) > self::FEATURES_LENGTH) {
                break;
            }
            $length += 1 + strlen($feature);
            $out[] = $feature;
        }

        return $out;
    }

    /**
     * The entries of a JSON object, at most $max of them; anything else has none.
     *
     * @return array<mixed>
     */
    private static function entries(mixed $value, int $max): array
    {
        return is_array($value) && ($value === [] || !array_is_list($value)) ? array_slice($value, 0, $max, true) : [];
    }

    /**
     * A usage figure: a whole number from 0 to MAX_USERS, else null.
     */
    private static function count(mixed $value): ?int
    {
        return is_int($value) && $value >= 0 && $value <= self::MAX_USERS ? $value : null;
    }

    /**
     * A Unix timestamp from the report as UTC DATETIME, or null if it is implausible.
     */
    private static function time(mixed $value, int $now): ?string
    {
        if (!is_int($value) || $value < self::MIN_TIMESTAMP || $value > $now + self::MAX_SKEW) {
            return null;
        }

        return gmdate('Y-m-d H:i:s', $value);
    }
}
