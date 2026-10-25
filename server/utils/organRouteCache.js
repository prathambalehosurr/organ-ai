const CACHE_SELECT = {
    mariadb: `SELECT distance_meters, duration_seconds, geometry, calculated_at FROM organ_route_cache
              WHERE origin_centre_id = ? AND destination_centre_id = ? AND provider = 'Geoapify'
                AND calculated_at >= DATE_SUB(UTC_TIMESTAMP(), INTERVAL 15 MINUTE)`,
    postgres: `SELECT distance_meters, duration_seconds, geometry, calculated_at FROM organ_route_cache
               WHERE origin_centre_id = $1 AND destination_centre_id = $2 AND provider = 'Geoapify'
                 AND calculated_at >= CURRENT_TIMESTAMP - INTERVAL '15 minutes'`,
};

const CACHE_UPSERT = {
    mariadb: `INSERT INTO organ_route_cache (origin_centre_id, destination_centre_id, provider, distance_meters, duration_seconds, geometry, calculated_at)
              VALUES (?, ?, 'Geoapify', ?, ?, ?, UTC_TIMESTAMP())
              ON DUPLICATE KEY UPDATE distance_meters = VALUES(distance_meters), duration_seconds = VALUES(duration_seconds),
                  geometry = VALUES(geometry), calculated_at = UTC_TIMESTAMP()`,
    postgres: `INSERT INTO organ_route_cache (origin_centre_id, destination_centre_id, provider, distance_meters, duration_seconds, geometry, calculated_at)
               VALUES ($1, $2, 'Geoapify', $3, $4, $5::jsonb, CURRENT_TIMESTAMP)
               ON CONFLICT (origin_centre_id, destination_centre_id, provider) DO UPDATE
               SET distance_meters = EXCLUDED.distance_meters, duration_seconds = EXCLUDED.duration_seconds,
                   geometry = EXCLUDED.geometry, calculated_at = CURRENT_TIMESTAMP`,
};

export async function getCachedOrganRoute(query, originCentreId, destinationCentreId) {
    const rows = await query(CACHE_SELECT, [originCentreId, destinationCentreId]);
    return rows[0] || null;
}

export function saveCachedOrganRoute(query, originCentreId, destinationCentreId, route) {
    return query(CACHE_UPSERT, [originCentreId, destinationCentreId, route.distance_meters,
        route.duration_seconds, route.geometry ? JSON.stringify(route.geometry) : null]);
}
