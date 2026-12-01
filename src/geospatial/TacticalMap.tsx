import { memo, useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import type {
  DetectionRecord,
  DisasterSector,
  NextBestViewRecommendation,
} from '@/types/disaster';
import { formatCoords, formatNumber, formatPct } from '@/utils/formatters';

interface TacticalMapProps {
  center: { lat: number; lng: number };
  zoom?: number;
  sectors: DisasterSector[];
  detections?: DetectionRecord[];
  nbvRecommendations?: NextBestViewRecommendation[];
  selectedSectorId?: string;
  onSelectSector?: (sectorId: string) => void;
  colorMode?: 'uncertainty' | 'severity';
  heightClassName?: string;
  coordinateProvenanceLabel?: string;
}

const TacticalGridLayerClass = L.GridLayer.extend({
  createTile(coords: L.Coords) {
    const tile = document.createElement('canvas');
    const size = this.getTileSize();
    tile.width = size.x;
    tile.height = size.y;
    const ctx = tile.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#070B12';
      ctx.fillRect(0, 0, size.x, size.y);

      ctx.strokeStyle = '#0D1524';
      ctx.lineWidth = 1;
      const step = 32;
      for (let i = step; i < size.x; i += step) {
        ctx.beginPath();
        ctx.moveTo(i, 0);
        ctx.lineTo(i, size.y);
        ctx.stroke();

        ctx.beginPath();
        ctx.moveTo(0, i);
        ctx.lineTo(size.x, i);
        ctx.stroke();
      }

      ctx.strokeStyle = '#152238';
      ctx.strokeRect(0, 0, size.x, size.y);

      ctx.fillStyle = '#243554';
      ctx.font = '10px monospace';
      ctx.fillText(`GRID ${coords.z}/${coords.x}/${coords.y}`, 8, 16);
    }
    return tile;
  },
}) as unknown as new () => L.GridLayer;

/**
 * Offline-safe dark tactical canvas grid layer so Leaflet always renders
 * cleanly without relying on external tile servers.
 */
function createTacticalGridLayer(): L.GridLayer {
  return new TacticalGridLayerClass();
}

function getSectorFillColor(sector: DisasterSector, mode: 'uncertainty' | 'severity'): string {
  if (mode === 'uncertainty') {
    if (sector.uncertaintyScore >= 0.7) return '#EF4444';
    if (sector.uncertaintyScore >= 0.45) return '#F59E0B';
    return '#22D3EE';
  }
  if (sector.hazardSeverity >= 8.5) return '#EF4444';
  if (sector.hazardSeverity >= 6.5) return '#F59E0B';
  return '#10B981';
}

function buildSectorPolygonStyle(
  sector: DisasterSector,
  isSelected: boolean,
  colorMode: 'uncertainty' | 'severity',
  showUncertaintyOverlay: boolean,
): L.PathOptions {
  const color = getSectorFillColor(sector, colorMode);
  return {
    color: isSelected ? '#22D3EE' : showUncertaintyOverlay ? color : '#334155',
    weight: isSelected ? 2.5 : 1.5,
    opacity: isSelected ? 1 : 0.75,
    fillColor: showUncertaintyOverlay ? color : '#1E293B',
    fillOpacity: showUncertaintyOverlay ? (isSelected ? 0.25 : 0.14) : isSelected ? 0.12 : 0.04,
    dashArray: sector.verificationStatus === 'unverified' ? '5 4' : undefined,
  };
}

export const TacticalMap = memo(function TacticalMap({
  center,
  zoom = 11,
  sectors,
  detections = [],
  nbvRecommendations = [],
  selectedSectorId,
  onSelectSector,
  colorMode = 'uncertainty',
  heightClassName = 'h-[420px]',
  coordinateProvenanceLabel = 'Demo Scenario Coordinates (Krishna Basin)',
}: TacticalMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const sectorGroupRef = useRef<L.LayerGroup | null>(null);
  const detectionGroupRef = useRef<L.LayerGroup | null>(null);
  const nbvGroupRef = useRef<L.LayerGroup | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const sectorLayersRef = useRef<
    Map<string, { polygon: L.Polygon; marker: L.Marker; sector: DisasterSector }>
  >(new Map());

  const onSelectSectorRef = useRef(onSelectSector);
  onSelectSectorRef.current = onSelectSector;
  const selectedSectorIdRef = useRef(selectedSectorId);
  selectedSectorIdRef.current = selectedSectorId;

  const [useSatelliteBase, setUseSatelliteBase] = useState(false);
  const [showUncertaintyOverlay, setShowUncertaintyOverlay] = useState(true);
  const [showDetections, setShowDetections] = useState(true);
  const [showUavPaths, setShowUavPaths] = useState(true);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || mapRef.current) return;

    const map = L.map(el, {
      center: [center.lat, center.lng],
      zoom,
      zoomControl: true,
      attributionControl: true,
    });

    createTacticalGridLayer().addTo(map);

    // River channel reference corridor (stylized demonstration hydrography)
    L.polyline(
      [
        [16.585, 80.625],
        [16.518, 80.676],
        [16.475, 80.742],
        [16.425, 80.828],
        [16.385, 80.885],
      ],
      {
        color: '#1E3A5F',
        weight: 5,
        opacity: 0.7,
      },
    ).addTo(map);

    const sectorGroup = L.layerGroup().addTo(map);
    const detectionGroup = L.layerGroup().addTo(map);
    const nbvGroup = L.layerGroup().addTo(map);

    mapRef.current = map;
    sectorGroupRef.current = sectorGroup;
    detectionGroupRef.current = detectionGroup;
    nbvGroupRef.current = nbvGroup;

    return () => {
      sectorLayersRef.current.clear();
      map.remove();
      mapRef.current = null;
      sectorGroupRef.current = null;
      detectionGroupRef.current = null;
      nbvGroupRef.current = null;
      tileLayerRef.current = null;
    };
    // Initialize map instance once on mount; view changes handled by setView effect below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    map.setView([center.lat, center.lng], zoom, { animate: false });
  }, [center.lat, center.lng, zoom]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (useSatelliteBase) {
      if (!tileLayerRef.current) {
        tileLayerRef.current = L.tileLayer(
          'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png',
          {
            attribution: '&copy; OpenStreetMap &copy; CARTO',
            maxZoom: 19,
          },
        );
      }
      tileLayerRef.current.addTo(map);
    } else if (tileLayerRef.current) {
      map.removeLayer(tileLayerRef.current);
    }
  }, [useSatelliteBase]);

  // Rebuild sector polygons & labels only when sector geometry or overlay styling mode changes
  useEffect(() => {
    const group = sectorGroupRef.current;
    if (!group) return;

    group.clearLayers();
    sectorLayersRef.current.clear();

    for (const sector of sectors) {
      const isSelected = sector.id === selectedSectorIdRef.current;
      const polygon = L.polygon(
        sector.polygonCoords.map((c) => [c.lat, c.lng] as [number, number]),
        buildSectorPolygonStyle(sector, isSelected, colorMode, showUncertaintyOverlay),
      );

      polygon.bindTooltip(
        `<div style="font-family:monospace;font-size:11px;">
          <strong>${sector.code}</strong> · ${sector.name}<br/>
          Uncertainty: ${formatPct(sector.uncertaintyScore)} | Severity: ${sector.hazardSeverity.toFixed(1)}/10 | Affected: ${formatNumber(sector.potentiallyAffectedPeople)}
        </div>`,
        { sticky: true },
      );

      polygon.on('click', () => {
        onSelectSectorRef.current?.(sector.id);
      });
      polygon.addTo(group);

      const labelIcon = L.divIcon({
        className: 'lifeline-sector-label',
        html: `<div style="background:#090E18;border:1px solid ${
          isSelected ? '#22D3EE' : '#283650'
        };color:#E2E8F0;padding:2px 6px;border-radius:3px;font-family:monospace;font-size:10px;white-space:nowrap;">${sector.code} · ${formatPct(sector.uncertaintyScore)}</div>`,
        iconSize: [96, 20],
        iconAnchor: [48, 10],
      });
      const marker = L.marker([sector.centroid.lat, sector.centroid.lng], {
        icon: labelIcon,
        interactive: true,
        keyboard: true,
        title: `${sector.code} · ${sector.name} (${formatPct(sector.uncertaintyScore)} uncertainty)`,
        alt: `${sector.code} ${sector.name}`,
      })
        .on('click', () => onSelectSectorRef.current?.(sector.id))
        .addTo(group);

      const markerEl = marker.getElement();
      if (markerEl) {
        markerEl.setAttribute('role', 'button');
        markerEl.setAttribute('aria-pressed', String(isSelected));
        markerEl.setAttribute(
          'aria-label',
          `Select sector ${sector.code} ${sector.name}, uncertainty ${formatPct(sector.uncertaintyScore)}, severity ${sector.hazardSeverity.toFixed(1)} out of 10`,
        );
        markerEl.addEventListener('keydown', (e: KeyboardEvent) => {
          if (e.key === ' ' || e.key === 'Enter') {
            e.preventDefault();
            onSelectSectorRef.current?.(sector.id);
          }
        });
      }

      sectorLayersRef.current.set(sector.id, { polygon, marker, sector });
    }
  }, [sectors, colorMode, showUncertaintyOverlay]);

  // Update selection highlight in place without rebuilding Leaflet layers or markers
  useEffect(() => {
    for (const [id, entry] of sectorLayersRef.current.entries()) {
      const isSelected = id === selectedSectorId;
      entry.polygon.setStyle(
        buildSectorPolygonStyle(entry.sector, isSelected, colorMode, showUncertaintyOverlay),
      );
      const markerEl = entry.marker.getElement();
      if (markerEl) {
        markerEl.setAttribute('aria-pressed', String(isSelected));
        const pill = markerEl.firstElementChild as HTMLElement | null;
        if (pill) {
          pill.style.borderColor = isSelected ? '#22D3EE' : '#283650';
        }
      }
    }
  }, [selectedSectorId, colorMode, showUncertaintyOverlay]);

  // Independent layer group for detection pins
  useEffect(() => {
    const group = detectionGroupRef.current;
    if (!group) return;

    group.clearLayers();
    if (!showDetections) return;

    for (const det of detections) {
      const markerColor =
        det.verificationState === 'uncertain'
          ? '#F59E0B'
          : det.verificationState === 'confirmed'
            ? '#EF4444'
            : '#22D3EE';

      L.circleMarker([det.coords.lat, det.coords.lng], {
        radius: 5,
        color: markerColor,
        weight: 1.5,
        fillColor: markerColor,
        fillOpacity: 0.75,
      })
        .bindPopup(
          `<div style="font-size:12px;line-height:1.4;">
            <div style="font-family:monospace;font-size:10px;color:#94A3B8;">${det.id} · ${det.sectorCode} (${det.provenance === 'gemini_live' ? 'Gemini Live' : 'Demo Coordinate'})</div>
            <div style="font-weight:600;margin-top:2px;">${det.label}</div>
            <div style="margin-top:4px;font-size:11px;color:#CBD5E1;">
              Confidence: ${formatPct(det.confidence)} | Uncertainty: ${formatPct(det.epistemicUncertainty)}
            </div>
            <div style="font-family:monospace;font-size:10px;color:#94A3B8;margin-top:4px;">${formatCoords(det.coords.lat, det.coords.lng)}</div>
          </div>`,
        )
        .addTo(group);
    }
  }, [detections, showDetections]);

  // Independent layer group for NBV flight corridors
  useEffect(() => {
    const group = nbvGroupRef.current;
    if (!group) return;

    group.clearLayers();
    if (!showUavPaths) return;

    for (const nbv of nbvRecommendations) {
      if (nbv.flightWaypoints.length < 2) continue;
      L.polyline(
        nbv.flightWaypoints.map((w) => [w.lat, w.lng] as [number, number]),
        {
          color: nbv.status === 'queued' || nbv.status === 'in_flight' ? '#22D3EE' : '#38BDF8',
          weight: 2,
          dashArray: '4 4',
          opacity: 0.85,
        },
      )
        .bindTooltip(
          `<div style="font-family:monospace;font-size:11px;">${nbv.id}: ${nbv.targetName} (${nbv.recommendedModality})</div>`,
        )
        .addTo(group);
    }
  }, [nbvRecommendations, showUavPaths]);

  const selectedSector = sectors.find((s) => s.id === selectedSectorId);

  return (
    <div className="relative overflow-hidden rounded-md border border-[#1B2538] bg-[#070B12]">
      <div
        ref={containerRef}
        role="region"
        aria-label="Interactive tactical disaster map"
        className={`w-full ${heightClassName}`}
      />

      <div aria-live="polite" className="sr-only">
        {selectedSector
          ? `Map focus: ${selectedSector.code} ${selectedSector.name}, uncertainty ${formatPct(selectedSector.uncertaintyScore)}.`
          : ''}
      </div>

      {/* Top-Right Provenance Stamp */}
      <div className="pointer-events-none absolute right-2.5 top-2.5 z-[400] max-w-[calc(100%-3.75rem)] truncate rounded border border-[#1B2538] bg-[#0D131F]/90 px-2.5 py-1 font-mono text-[10px] text-slate-300">
        {coordinateProvenanceLabel}
      </div>

      {/* Bottom-Left Layer Controls & Legend */}
      <div
        role="group"
        aria-label="Map legend and layer controls"
        className="pointer-events-auto absolute bottom-2.5 left-2.5 z-[400] flex max-w-[calc(100%-1.25rem)] flex-wrap items-center gap-2 rounded border border-[#1B2538] bg-[#0D131F]/95 px-2.5 py-1.5 font-mono text-[10px] text-slate-300"
      >
        <span className="flex items-center gap-1">
          <span className="h-2 w-2 rounded-full bg-red-500" aria-hidden="true" />
          Critical
        </span>
        <span className="flex items-center gap-1">
          <span className="h-2 w-2 rounded-full bg-amber-400" aria-hidden="true" />
          Uncertain
        </span>
        <span className="flex items-center gap-1">
          <span className="h-2 w-2 rounded-full bg-cyan-400" aria-hidden="true" />
          Verified / NBV
        </span>

        <span className="text-slate-600" aria-hidden="true">
          |
        </span>

        <button
          type="button"
          onClick={() => setShowUncertaintyOverlay((v) => !v)}
          aria-pressed={showUncertaintyOverlay}
          aria-label="Toggle Zones overlay"
          className={`rounded border px-1.5 py-0.5 ${
            showUncertaintyOverlay
              ? 'border-cyan-500/40 bg-cyan-950/35 text-cyan-200'
              : 'border-[#283650] bg-[#121A2A] text-slate-300'
          }`}
        >
          Zones
        </button>
        <button
          type="button"
          onClick={() => setShowDetections((v) => !v)}
          aria-pressed={showDetections}
          aria-label="Toggle Detections overlay"
          className={`rounded border px-1.5 py-0.5 ${
            showDetections
              ? 'border-cyan-500/40 bg-cyan-950/35 text-cyan-200'
              : 'border-[#283650] bg-[#121A2A] text-slate-300'
          }`}
        >
          Detections
        </button>
        <button
          type="button"
          onClick={() => setShowUavPaths((v) => !v)}
          aria-pressed={showUavPaths}
          aria-label="Toggle UAV Paths overlay"
          className={`rounded border px-1.5 py-0.5 ${
            showUavPaths
              ? 'border-cyan-500/40 bg-cyan-950/35 text-cyan-200'
              : 'border-[#283650] bg-[#121A2A] text-slate-300'
          }`}
        >
          UAV Paths
        </button>
        <button
          type="button"
          onClick={() => setUseSatelliteBase((v) => !v)}
          aria-pressed={useSatelliteBase}
          aria-label={useSatelliteBase ? 'Switch to Grid Only map' : 'Switch to Base Map tiles'}
          className="rounded border border-[#283650] bg-[#121A2A] px-1.5 py-0.5 text-slate-300 hover:border-cyan-400/60 hover:text-cyan-200"
        >
          {useSatelliteBase ? 'Grid Only' : 'Base Map'}
        </button>
      </div>
    </div>
  );
});
