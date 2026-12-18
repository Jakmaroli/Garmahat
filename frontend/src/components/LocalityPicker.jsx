import { useState } from 'react';
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl';
import { Selector } from '@astryxdesign/core/Selector';
import { TextInput } from '@astryxdesign/core/TextInput';
import { Button } from '@astryxdesign/core/Button';
import { api } from '../lib/api';

const PLACE_KEY = 'garmahat.donor.place';

/** The last place this donor used, or null. Never throws (storage may be off). */
export function loadPlace() {
  try {
    const p = JSON.parse(localStorage.getItem(PLACE_KEY));
    return p && typeof p === 'object' && p.city ? p : null;
  } catch {
    return null;
  }
}
export function savePlace(place) {
  try { localStorage.setItem(PLACE_KEY, JSON.stringify(place)); } catch { /* storage off: fine */ }
}

/** True when the place is enough to ask for matches. */
export function placeReady(place) {
  if (!place) return false;
  if (place.mode === 'locality') return Boolean(place.city && place.locality);
  return Number.isFinite(place.lat) && Number.isFinite(place.lng);
}

/** What /api/match takes as origin. */
export function placeOrigin(place) {
  if (place.mode === 'locality') return { city: place.city, locality: place.locality };
  return { lat: place.lat, lng: place.lng };
}

/** Short words for where the donor is: "Saraswathipuram" / "your location". */
export function placeName(place) {
  if (!place) return '';
  if (place.mode === 'locality') return place.locality;
  if (place.mode === 'gps') return 'your location';
  return place.label || 'the address you typed';
}

const canLocate = () => typeof navigator !== 'undefined' && Boolean(navigator.geolocation);

/**
 * Where the donor is: a city, then a locality (the main path), or a typed address we geocode,
 * or the phone's location (optional, hidden if the browser can't or won't give it).
 */
export default function LocalityPicker({ cities, value, onChange, error }) {
  const cityNames = Object.keys(cities || {});
  const city = value?.city && cities?.[value.city] ? value.city : cityNames[0];
  const localities = cities?.[city] || [];

  const [address, setAddress] = useState(value?.mode === 'address' ? value.query || '' : '');
  const [finding, setFinding] = useState(false);
  const [addrError, setAddrError] = useState('');
  const [locating, setLocating] = useState(false);
  const [gpsOff, setGpsOff] = useState(!canLocate());
  const [gpsNote, setGpsNote] = useState('');

  const pickCity = (c) => {
    setAddrError('');
    onChange({ mode: 'locality', city: c, locality: c === value?.city && value?.mode === 'locality' ? value.locality : null });
  };
  const pickLocality = (loc) => {
    setAddrError('');
    onChange({ mode: 'locality', city, locality: loc });
  };

  const findAddress = async () => {
    const q = address.trim();
    if (q.length < 3) { setAddrError('Type a street, landmark or locality, at least 3 letters.'); return; }
    setFinding(true);
    setAddrError('');
    try {
      const hit = await api.geocode(q, city);
      onChange({ mode: 'address', city, query: q, label: hit.label, lat: hit.lat, lng: hit.lng });
    } catch (e) {
      setAddrError(e.status === 404 ? "We couldn't find that place. Try a nearby locality name." : e.message);
    } finally {
      setFinding(false);
    }
  };

  const useMyLocation = () => {
    if (!canLocate()) { setGpsOff(true); return; }
    setLocating(true);
    setGpsNote('');
    try {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          setLocating(false);
          onChange({ mode: 'gps', city, lat: pos.coords.latitude, lng: pos.coords.longitude, label: 'Your location' });
        },
        () => {
          setLocating(false);
          setGpsOff(true);
          setGpsNote("We couldn't get your location. Pick your locality instead.");
        },
        { enableHighAccuracy: false, timeout: 8000, maximumAge: 600000 },
      );
    } catch {
      setLocating(false);
      setGpsOff(true);
      setGpsNote("We couldn't get your location. Pick your locality instead.");
    }
  };

  const usingOther = value?.mode === 'address' || value?.mode === 'gps';

  return (
    <div className="lp">
      <SegmentedControl label="City" value={city || ''} onChange={pickCity} layout="fill" size="lg">
        {cityNames.map((c) => <SegmentedControlItem key={c} value={c} label={c} />)}
      </SegmentedControl>

      <Selector
        label="Your locality"
        size="lg"
        width="100%"
        placeholder="Pick your locality"
        hasSearch={localities.length > 8}
        searchPlaceholder="Search localities"
        options={localities.map((l) => ({ value: l, label: l }))}
        value={value?.mode === 'locality' ? value.locality || undefined : undefined}
        onChange={(v) => v && pickLocality(v)}
        status={error && !usingOther ? { type: 'error', message: error } : undefined}
      />

      <div className="lp__or">
        <TextInput
          label="Or type your address"
          description="A street, landmark or area. We only use it to measure distance."
          size="lg"
          width="100%"
          value={address}
          onChange={(v) => { setAddress(v); setAddrError(''); }}
          onEnter={findAddress}
          enterKeyHint="search"
          autoComplete="street-address"
          status={addrError ? { type: 'error', message: addrError } : undefined}
        />
        <Button label="Find" size="lg" onClick={findAddress} isLoading={finding} />
      </div>

      {value?.mode === 'address' ? (
        <p className="lp__found" role="status">Measuring from <strong>{value.label}</strong></p>
      ) : null}
      {value?.mode === 'gps' ? (
        <p className="lp__found" role="status">Measuring from <strong>your location</strong></p>
      ) : null}

      {!gpsOff ? (
        <div>
          <Button label="Use my location" variant="ghost" size="lg" onClick={useMyLocation} isLoading={locating} />
        </div>
      ) : null}
      {gpsNote ? <p className="lp__note" role="status">{gpsNote}</p> : null}
    </div>
  );
}
