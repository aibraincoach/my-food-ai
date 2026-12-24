#!/usr/bin/env node
// #1592 / #1225 Step B: known-restaurant check against the imported Overture area files.
// usage: node --import tsx scripts/venues/known_restaurants_check.mjs <points.json> <store-root> <out.json>
import {readFileSync, writeFileSync} from 'node:fs';
import {createLocalVenueStore} from '../../src/lib/venues/local-store.ts';
import {nearbyVenues, searchVenues} from '../../src/lib/venues/lookup.ts';

const [pointsFile, root, outFile] = process.argv.slice(2);
if (!pointsFile || !root || !outFile) { console.error('usage: known_restaurants_check.mjs <points.json> <store-root> <out.json>'); process.exit(2); }
const points = JSON.parse(readFileSync(pointsFile, 'utf8'));
const store = createLocalVenueStore(root);

function normalise(value) {
  return String(value ?? '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/['’`]/g, '').replace(/[^a-z0-9\u3000-\u9fff\uff00-\uffef]+/g, ' ').trim();
}
function nameMatches(venueName, restaurant) {
  const venue = normalise(venueName), target = normalise(restaurant);
  if (!venue || !target) return false;
  if (venue.includes(target) || target.includes(venue)) return true;
  const targetTokens = target.split(' ').filter(token => token.length >= 3);
  const venueTokens = new Set(venue.split(' ').filter(token => token.length >= 3));
  if (!targetTokens.length) return false;
  const hits = targetTokens.filter(token => venueTokens.has(token));
  return hits.length >= Math.min(2, targetTokens.length) || (targetTokens.length === 1 && hits.length === 1);
}

const results = [];
for (const point of points) {
  const nearby = await nearbyVenues(store, {lat: point.lat, lng: point.lng});
  const venues = nearby.ok ? nearby.venues : [];
  const firstFive = venues.slice(0, 5);
  const matchAll = venues.find(venue => nameMatches(venue.name, point.name)) ?? null;
  const matchFirstFive = firstFive.find(venue => nameMatches(venue.name, point.name)) ?? null;
  const search = await searchVenues(store, {lat: point.lat, lng: point.lng}, point.name);
  const searchTop = search.ok ? search.venues.slice(0, 5).find(venue => nameMatches(venue.name, point.name)) ?? null : null;
  results.push({
    name: point.name, country: point.country, lat: point.lat, lng: point.lng,
    nearbyCount: venues.length,
    within150: Boolean(matchAll),
    within150Match: matchAll ? {name: matchAll.name, distance_m: matchAll.distance_m, confidence: matchAll.confidence} : null,
    inFirstFive: Boolean(matchFirstFive),
    firstFive: firstFive.map(venue => ({name: venue.name, distance_m: venue.distance_m, confidence: venue.confidence})),
    searchFound: Boolean(searchTop),
    searchTop: searchTop ? {name: searchTop.name, distance_m: searchTop.distance_m, confidence: searchTop.confidence} : null,
  });
}
const summary = {
  release: '2026-12-16.0',
  points: results.length,
  within150: results.filter(row => row.within150).length,
  inFirstFive: results.filter(row => row.inFirstFive).length,
  searchFound: results.filter(row => row.searchFound).length,
  missesFirstFive: results.filter(row => !row.inFirstFive).map(row => row.name),
  misses150: results.filter(row => !row.within150).map(row => row.name),
  missesSearch: results.filter(row => !row.searchFound).map(row => row.name),
  results,
};
writeFileSync(outFile, JSON.stringify(summary, null, 2) + '\n');
console.log(JSON.stringify({points: summary.points, within150: summary.within150, inFirstFive: summary.inFirstFive, searchFound: summary.searchFound, missesFirstFive: summary.missesFirstFive}));
