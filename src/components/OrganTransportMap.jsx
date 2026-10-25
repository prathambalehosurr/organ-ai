import { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { formatDateTime } from '../constants.js';
import { useI18n } from '../i18n.jsx';

const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[character]));

function createCustomPin(color, label) {
    return L.divIcon({
        className: 'custom-map-pin',
        html: `<div style="background-color: ${color}; color: #fff; width: 28px; height: 28px; border-radius: 50%; display: flex; align-items: center; justify-content: center; font-size: 13px; font-weight: bold; border: 2px solid #fff; box-shadow: 0 2px 6px rgba(0,0,0,0.35);">${label}</div>`,
        iconSize: [28, 28],
        iconAnchor: [14, 14],
        popupAnchor: [0, -14],
    });
}

export default function OrganTransportMap({
    origin,
    destination,
    route,
    straightLineMeters,
    externalMapUrl,
}) {
    const { t } = useI18n();
    const mapContainerRef = useRef(null);
    const mapInstanceRef = useRef(null);
    const routeLayerRef = useRef(null);
    const [tilesFailed, setTilesFailed] = useState(false);

    const isAvailable = route?.status === 'available' && Number.isFinite(route?.distance_meters) && Number.isFinite(route?.duration_seconds) &&
        (route.geometry?.type === 'LineString' || route.geometry?.type === 'MultiLineString');
    const routeUnavailableMessage = route?.reason === 'missing_key'
        ? t('Geoapify is not configured. Add GEOAPIFY_API_KEY to server/.env to enable live demo routing.')
        : route?.reason === 'timeout'
            ? t('Geoapify routing timed out. No road route was calculated.')
            : route?.reason === 'invalid_response'
                ? t('Geoapify returned an invalid route. No road route was calculated.')
                : route?.reason === 'api_error'
                    ? t('Geoapify could not calculate this route. Check the server API key and provider availability.')
                    : t('Geoapify road routing could not be calculated. No road ETA or road distance is displayed.');
    const distanceKm = isAvailable ? (route.distance_meters / 1000).toFixed(3) : null;
    const durationMin = isAvailable ? Math.floor(route.duration_seconds / 60) : null;
    const straightLineKm = Number.isFinite(straightLineMeters) ? (straightLineMeters / 1000).toFixed(1) : null;

    useEffect(() => {
        if (!mapContainerRef.current) return;

        // Cleanup existing map instance
        if (mapInstanceRef.current) {
            mapInstanceRef.current.remove();
            mapInstanceRef.current = null;
        }

        const validOrigin = origin && Number.isFinite(origin.latitude) && Number.isFinite(origin.longitude);
        const validDest = destination && Number.isFinite(destination.latitude) && Number.isFinite(destination.longitude);

        if (!validOrigin && !validDest) return;
        setTilesFailed(false);

        const defaultCenter = validOrigin
            ? [origin.latitude, origin.longitude]
            : [destination.latitude, destination.longitude];

        const map = L.map(mapContainerRef.current, {
            center: defaultCenter,
            zoom: 11,
            zoomControl: true,
        });
        mapInstanceRef.current = map;

        // Geoapify & OpenStreetMap attribution
        const tiles = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
            maxZoom: 19,
            attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap contributors</a>',
        }).addTo(map);
        tiles.on('tileerror', () => setTilesFailed(true));

        const markers = [];

        if (validOrigin) {
            const originMarker = L.marker([origin.latitude, origin.longitude], {
                icon: createCustomPin('#16a34a', 'A'),
                title: origin.name || t('Origin Hospital'),
            }).addTo(map);
            originMarker.bindPopup(`<strong>${escapeHtml(t('Demo origin (retrieval centre)'))}</strong><br/>${escapeHtml(origin.name)}<br/><small>${origin.latitude.toFixed(5)}, ${origin.longitude.toFixed(5)}</small>`);
            markers.push(originMarker);
        }

        if (validDest) {
            const destMarker = L.marker([destination.latitude, destination.longitude], {
                icon: createCustomPin('#dc2626', 'B'),
                title: destination.name || t('Destination Hospital'),
            }).addTo(map);
            destMarker.bindPopup(`<strong>${escapeHtml(t('Demo destination (candidate hospital)'))}</strong><br/>${escapeHtml(destination.name)}<br/><small>${destination.latitude.toFixed(5)}, ${destination.longitude.toFixed(5)}</small>`);
            markers.push(destMarker);
        }

        return () => {
            if (mapInstanceRef.current) {
                mapInstanceRef.current.remove();
                mapInstanceRef.current = null;
                routeLayerRef.current = null;
            }
        };
    }, [origin?.latitude, origin?.longitude, origin?.name, destination?.latitude, destination?.longitude, destination?.name, t]);

    useEffect(() => {
        const map = mapInstanceRef.current;
        if (!map) return;

        if (routeLayerRef.current) {
            map.removeLayer(routeLayerRef.current);
            routeLayerRef.current = null;
        }

        if (isAvailable && route.geometry) {
            try {
                const routeLayer = L.geoJSON(route.geometry, {
                    style: {
                        color: '#0284c7',
                        weight: 5,
                        opacity: 0.85,
                        lineJoin: 'round',
                        lineCap: 'round',
                    },
                }).addTo(map);
                routeLayerRef.current = routeLayer;
                map.fitBounds(routeLayer.getBounds(), { padding: [35, 35] });
            } catch {
                // Invalid provider geometry leaves the centre markers visible without drawing a false route.
            }
        } else if (origin && destination && Number.isFinite(origin.latitude) && Number.isFinite(origin.longitude) &&
            Number.isFinite(destination.latitude) && Number.isFinite(destination.longitude)) {
            const straightLine = L.polyline(
                [[origin.latitude, origin.longitude], [destination.latitude, destination.longitude]],
                { color: '#94a3b8', weight: 2, dashArray: '6, 8', opacity: 0.7 }
            ).addTo(map);
            straightLine.bindPopup(t('Approximate straight-line indication only; road geometry unavailable.'));
            routeLayerRef.current = straightLine;
            map.fitBounds(straightLine.getBounds(), { padding: [40, 40] });
        }

        return () => {
            if (routeLayerRef.current && mapInstanceRef.current === map) {
                map.removeLayer(routeLayerRef.current);
                routeLayerRef.current = null;
            }
        };
    }, [origin?.latitude, origin?.longitude, destination?.latitude, destination?.longitude, route, isAvailable, t]);

    return (
        <div className="stack" style={{ gap: '0.85rem' }}>
            {/* Map Container */}
            <div
                ref={mapContainerRef}
                role="region"
                aria-label={t('Interactive demo road route map')}
                style={{
                    height: '380px',
                    width: '100%',
                    borderRadius: '8px',
                    border: '1px solid var(--border, #e5e0dc)',
                    background: '#f1f5f9',
                    zIndex: 0,
                }}
            />

            {tilesFailed && (
                <div role="status" className="muted small">
                    Some street map tiles could not be loaded. Route details and map controls remain available.
                </div>
            )}

            {/* Road Routing Status & Metrics */}
            {isAvailable ? (
                <div style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
                    gap: '0.75rem',
                    background: 'var(--surface-sunken, #f8f6f5)',
                    padding: '0.9rem',
                    borderRadius: '8px',
                    border: '1px solid var(--border, #e5e0dc)',
                }}>
                    <div>
                        <div className="muted small">{t('Demo road distance')}</div>
                        <div style={{ fontSize: '1.2rem', fontWeight: 600 }}>{distanceKm} km {t('road')}</div>
                    </div>
                    <div>
                        <div className="muted small">{t('Estimated demo driving time')}</div>
                        <div style={{ fontSize: '1.2rem', fontWeight: 600 }}>{durationMin} min {route.duration_seconds % 60} sec {t('estimated')}</div>
                    </div>
                    <div>
                        <div className="muted small">{t('Routing Provider')}</div>
                        <div style={{ fontSize: '1rem', fontWeight: 500 }}>
                            {route.provider || 'Geoapify'}
                        </div>
                    </div>
                    <div>
                        <div className="muted small">{t('Calculated At')}</div>
                        <div style={{ fontSize: '0.85rem' }}>
                            {route.calculated_at ? formatDateTime(route.calculated_at) : '–'}
                        </div>
                    </div>
                </div>
            ) : (
                <div style={{
                    padding: '0.9rem 1.1rem',
                    borderRadius: '8px',
                    border: '1px solid #fcd34d',
                    backgroundColor: '#fffbeb',
                    color: '#92400e',
                }}>
                    <strong style={{ display: 'block', marginBottom: '0.25rem' }}>
                        {t('Road routing unavailable')}
                    </strong>
                    <div style={{ fontSize: '0.9rem', lineHeight: 1.4 }}>
                        {routeUnavailableMessage}
                    </div>
                    {straightLineKm && (
                        <div style={{ marginTop: '0.4rem', fontSize: '0.85rem', fontWeight: 500 }}>
                            {t('Approximate straight-line distance: {km} km (approximate straight-line only; not a road route; no road ETA available).', { km: straightLineKm })}
                        </div>
                    )}
                </div>
            )}

            {/* Travel time disclaimers & external map navigation */}
            <div style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: '0.75rem',
                fontSize: '0.85rem',
            }}>
                <div className="muted" style={{ maxWidth: '640px' }}>
                    {t('Demo driving-time estimate from Geoapify; not an actual transport duration, clinical time limit, guaranteed travel time, or live traffic estimate.')}
                </div>
                {externalMapUrl && (
                    <a
                        href={externalMapUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="btn btn-sm btn-secondary"
                        style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}
                    >
                        <span>{t('Open demo route in external map')}</span> &rarr;
                    </a>
                )}
            </div>
        </div>
    );
}
