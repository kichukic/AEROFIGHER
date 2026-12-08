import { MapId, Obstacle } from './types';

export interface MapPalette {
  sky: string; // arena background
  grid: string;
  cloud: string;
  zone: string; // outside-the-arena tint
  border: string;
  rock: string; // obstacle fill
  rockEdge: string;
  rockTop: string; // highlight
}

export interface MapDef {
  id: MapId;
  label: string;
  description: string;
  w: number;
  h: number;
  cloudDensity: number; // clouds per 100k px²
  palette: MapPalette;
  obstacles: Obstacle[];
}

export const MAPS: Record<MapId, MapDef> = {
  farmland: {
    id: 'farmland',
    label: 'Farmland Basin',
    description: 'AA flak bunkers, explosive fuel silos & thunderstorm tailwinds',
    w: 7280,
    h: 4940,
    cloudDensity: 0.05,
    palette: {
      sky: '#142a1b', grid: 'rgba(0,245,212,0.06)', cloud: 'rgba(255,255,255,0.45)', zone: 'rgba(220,30,50,0.32)',
      border: 'rgba(0,245,212,0.85)', rock: '#2d3b24', rockEdge: '#172212', rockTop: '#4e6b3c',
    },
    obstacles: [],
  },
  ocean: {
    id: 'ocean',
    label: 'Naval Trench',
    description: 'Moving CV-88 carrier, offshore rig SAMs & typhoon slingshots',
    w: 7280,
    h: 4940,
    cloudDensity: 0.06,
    palette: {
      sky: '#091c33', grid: 'rgba(0,229,255,0.08)', cloud: 'rgba(255,255,255,0.5)', zone: 'rgba(255,40,60,0.32)',
      border: 'rgba(0,229,255,0.9)', rock: '#123652', rockEdge: '#081a29', rockTop: '#00f0ff',
    },
    obstacles: [],
  },
};

export const MAP_IDS: MapId[] = ['farmland', 'ocean'];