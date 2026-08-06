import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import {
  findPdpPresentation,
  extractAmenities,
  extractHighlights,
  compactSearchResult,
  findNodeLocation,
  extractLocationCoordinate,
  recoverLocationSection,
  extractMediaTour,
} from "../dist/util.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const fx = JSON.parse(
  readFileSync(join(__dirname, "fixtures", "pdp-presentation.json"), "utf8")
);
const BASE = "https://www.airbnb.com";

test("findPdpPresentation locates the branch without hardcoding an index", () => {
  assert.ok(findPdpPresentation(fx.healthy));
  assert.equal(findPdpPresentation(fx.noPdpBranch), null);
  assert.equal(findPdpPresentation({}), null);
  assert.equal(findPdpPresentation(null), null);
});

test("extractAmenities keeps struck-through amenities under Airbnb's own 'Not included' group", () => {
  const out = extractAmenities(findPdpPresentation(fx.healthy));
  const heat = out.seeAllAmenitiesGroups.find((g) => g.title === "Heating and cooling");
  const not = out.seeAllAmenitiesGroups.find((g) => g.title === "Not included");
  assert.deepEqual(heat.amenities, ["Central air conditioning", "Ceiling fan"]);
  // available:false is how Airbnb renders a struck-through amenity. Airbnb files
  // these under a group of their own ("Not included") whose name already carries
  // the meaning, so the items are not individually marked here — only a group
  // mixing both states marks its unavailable items.
  assert.deepEqual(not.amenities, ["Dryer", "Hot water"]);
});

test("a group mixing available and unavailable items marks the unavailable ones", () => {
  const pdp = {
    amenities: {
      seeAllAmenitiesGroups: [
        {
          title: "Laundry",
          amenities: [
            { title: "Washer", available: true },
            { title: "Dryer", available: false },
          ],
        },
      ],
    },
  };
  const out = extractAmenities(pdp);
  assert.deepEqual(out.seeAllAmenitiesGroups[0].amenities, [
    "Washer",
    "Dryer — unavailable",
  ]);
});

test("extractHighlights joins a subtitle onto its title when present", () => {
  const out = extractHighlights(findPdpPresentation(fx.healthy));
  assert.deepEqual(out.highlights, [
    "Dive right in: This is one of the few places in the area with a pool.",
    "Peace and quiet",
  ]);
});

// --- partial extraction: one field failing must not cost the others ---

test("amenities still extract when highlights are gone", () => {
  const pdp = findPdpPresentation(fx.amenitiesOnly);
  const amenities = extractAmenities(pdp);
  assert.ok(amenities, "amenities must survive a missing highlights field");
  assert.deepEqual(amenities.seeAllAmenitiesGroups[0].amenities, [
    "AC - split type ductless system",
  ]);
  assert.equal(extractHighlights(pdp), null, "missing highlights report as null, not as an error");
});

test("a malformed amenity group does not destroy the healthy groups around it", () => {
  const out = extractAmenities(findPdpPresentation(fx.partiallyMalformedGroups));
  const titles = out.seeAllAmenitiesGroups.map((g) => g.title);
  assert.ok(titles.includes("Bathroom"), "groups before the bad one must survive");
  assert.ok(titles.includes("Kitchen"), "groups after the bad one must survive");
  const bathroom = out.seeAllAmenitiesGroups.find((g) => g.title === "Bathroom");
  assert.deepEqual(bathroom.amenities, ["Hair dryer"]);
});

test("extraction returns null rather than throwing when the branch moves", () => {
  assert.equal(extractAmenities(null), null);
  assert.equal(extractAmenities({}), null);
  assert.equal(extractHighlights(null), null);
  assert.equal(extractHighlights({}), null);
});

// --- BLOCKER: base64 decoding must not fabricate a listing id ---

test("compactSearchResult rejects a corrupt id that decodes to a colon-bearing string", () => {
  // Buffer.from(x, "base64") does NOT throw on invalid input - it silently skips
  // invalid characters and decodes the rest. The hyphen here is ignored, so this
  // garbage decodes cleanly to "Corrupt:12345" and a naive split(":")[1] yields the
  // plausible-looking id "12345" for a listing that does not exist.
  const corrupt = { demandStayListing: { id: "Q29ycnVwdDox-MjM0NQ==" } };
  const out = compactSearchResult(corrupt, BASE);
  assert.ok(!("id" in out), "a corrupt id must be omitted, never guessed");
  assert.ok(!("url" in out), "no url may be built from a fabricated id");
});

test("compactSearchResult accepts a genuine DemandStayListing id", () => {
  const real = { demandStayListing: { id: "RGVtYW5kU3RheUxpc3Rpbmc6NTM2MTA3MTU=" } };
  const out = compactSearchResult(real, BASE);
  assert.equal(out.id, "53610715");
  assert.equal(out.url, "https://www.airbnb.com/rooms/53610715");
});

test("compactSearchResult rejects a decoded value with the wrong prefix", () => {
  // Base64 of "SomethingElse:53610715" - valid base64, wrong entity.
  const wrong = { demandStayListing: { id: Buffer.from("SomethingElse:53610715").toString("base64") } };
  assert.ok(!("id" in compactSearchResult(wrong, BASE)));
});

test("compactSearchResult rejects a non-numeric listing id", () => {
  const wrong = { demandStayListing: { id: Buffer.from("DemandStayListing:abc").toString("base64") } };
  assert.ok(!("id" in compactSearchResult(wrong, BASE)));
});

// --- LOCATION_DEFAULT recovery: same silent-failure mode PR #42 fixed for
// amenities/highlights, but LOCATION_DEFAULT recovers from node.location, a
// sibling of node.pdpPresentation, rather than from pdpPresentation itself. ---

test("findNodeLocation locates node.location without hardcoding an index", () => {
  assert.ok(findNodeLocation(fx.healthy));
  assert.equal(findNodeLocation(fx.noLocationBranch), null);
  assert.equal(findNodeLocation({}), null);
  assert.equal(findNodeLocation(null), null);
});

test("extractLocationCoordinate reads a real lat/lng off the node", () => {
  const out = extractLocationCoordinate(findNodeLocation(fx.healthy));
  assert.deepEqual(out, { lat: 45.3535, lng: -121.9452 });
});

test("extractLocationCoordinate returns null rather than a fabricated pair when stubbed", () => {
  assert.equal(extractLocationCoordinate(findNodeLocation(fx.locationStubbed)), null);
  assert.equal(extractLocationCoordinate(findNodeLocation(fx.noLocationBranch)), null);
  assert.equal(extractLocationCoordinate(null), null);
  assert.equal(extractLocationCoordinate({}), null);
});

test("extractLocationCoordinate rejects a half-formed pair (only one of lat/lng present)", () => {
  assert.equal(extractLocationCoordinate({ coordinate: { latitude: 45.3535 } }), null);
  assert.equal(extractLocationCoordinate({ coordinate: { longitude: -121.9452 } }), null);
});

test("recoverLocationSection passes a section with valid lat/lng through untouched", () => {
  const sections = [{ id: "LOCATION_DEFAULT", lat: 1, lng: 2, title: "Where you'll be" }];
  const out = recoverLocationSection(sections, { lat: 45.3535, lng: -121.9452 });
  assert.deepEqual(out, sections);
  assert.notEqual(out[0].lat, 45.3535, "present-and-valid values must win over recovery");
});

test("recoverLocationSection fills in a stubbed LOCATION_DEFAULT section from the recovered coordinate", () => {
  const sections = [{ id: "LOCATION_DEFAULT" }];
  const out = recoverLocationSection(sections, { lat: 45.3535, lng: -121.9452 });
  assert.equal(out.length, 1);
  assert.deepEqual(out[0], { id: "LOCATION_DEFAULT", lat: 45.3535, lng: -121.9452 });
});

test("recoverLocationSection adds LOCATION_DEFAULT when the section is absent entirely", () => {
  const sections = [{ id: "AMENITIES_DEFAULT" }];
  const out = recoverLocationSection(sections, { lat: 45.3535, lng: -121.9452 });
  assert.equal(out.length, 2);
  const loc = out.find((s) => s.id === "LOCATION_DEFAULT");
  assert.deepEqual(loc, { id: "LOCATION_DEFAULT", lat: 45.3535, lng: -121.9452 });
});

test("recoverLocationSection changes nothing when neither source has coordinates", () => {
  const sections = [{ id: "LOCATION_DEFAULT" }];
  const out = recoverLocationSection(sections, null);
  assert.deepEqual(out, sections);
  assert.ok(!("lat" in out[0]), "must omit lat rather than fabricate one");
  assert.ok(!("lng" in out[0]), "must omit lng rather than fabricate one");
});

test("recoverLocationSection never throws and never emits null/0 coordinates", () => {
  assert.doesNotThrow(() => recoverLocationSection([], null));
  const out = recoverLocationSection([], null);
  assert.deepEqual(out, []);
});

// --- photo tour (mediaTour / sleepingArrangements / bathroomsTour): per-room
// amenity fingerprint is the primary payload, not the images. A listing can claim
// N bedrooms while one "bedroom" stop is missing the amenities its peers all carry
// (Clothing storage, Hangers, Essentials, Room-darkening shades) - that gap is what
// exposes a capacity-vs-reality mismatch on a group trip. Raw image data (uri,
// imageId, assetMetadata, tags) is deliberately never emitted: this fork's whole
// selling point is staying far below stock token cost. ---

test("extractMediaTour returns stop names, deduped captions, and per-room amenities", () => {
  const pdp = findPdpPresentation(fx.photoTour);
  const out = extractMediaTour(pdp?.mediaTour);
  assert.equal(out.sectionTitle, "Photo tour");

  const bedroom1 = out.stops.find((s) => s.name === "Bedroom 1");
  assert.deepEqual(bedroom1.captions, [
    "Master bedroom with king bed and attached master bathroom on main level",
  ]);
  assert.deepEqual(bedroom1.amenities, [
    "King bed",
    "Bed linens",
    "Clothing storage",
    "Essentials",
    "Extra pillows and blankets",
    "Hangers",
    "Heating",
    "Room-darkening shades",
  ]);

  // Never emit image internals - that's the whole point of the compact shape.
  const json = JSON.stringify(out);
  assert.ok(!json.includes("imageId"));
  assert.ok(!json.includes("assetMetadata"));
  assert.ok(!json.includes("uri"));
  assert.ok(!json.includes("tags"));
});

test("extractMediaTour surfaces the real-world discriminator: Bedroom 5 is missing amenities Bedrooms 1-4 all carry, Game room lists Bed linens", () => {
  const pdp = findPdpPresentation(fx.photoTour);
  const out = extractMediaTour(pdp?.mediaTour);

  const b1 = out.stops.find((s) => s.name === "Bedroom 1").amenities;
  const b2 = out.stops.find((s) => s.name === "Bedroom 2").amenities;
  const b3 = out.stops.find((s) => s.name === "Bedroom 3").amenities;
  const b4 = out.stops.find((s) => s.name === "Bedroom 4").amenities;
  const b5 = out.stops.find((s) => s.name === "Bedroom 5").amenities;
  const gameRoom = out.stops.find((s) => s.name === "Game room").amenities;

  for (const amenity of ["Clothing storage", "Hangers", "Essentials", "Room-darkening shades"]) {
    assert.ok(b1.includes(amenity), `Bedroom 1 must list ${amenity}`);
    assert.ok(b2.includes(amenity), `Bedroom 2 must list ${amenity}`);
    assert.ok(b3.includes(amenity), `Bedroom 3 must list ${amenity}`);
    assert.ok(b4.includes(amenity), `Bedroom 4 must list ${amenity}`);
    assert.ok(!b5.includes(amenity), `Bedroom 5 must NOT list ${amenity} - this is the discriminator`);
  }
  assert.ok(gameRoom.includes("Bed linens"), "Game room lists Bed linens despite not being a bedroom stop");
});

test("extractMediaTour drops null captions but keeps the stop's other captions", () => {
  const pdp = findPdpPresentation(fx.photoTourCaptionEdgeCases);
  const out = extractMediaTour(pdp?.mediaTour);
  const kitchen = out.stops.find((s) => s.name === "Kitchen");
  // null caption dropped, whitespace-only caption dropped, duplicate "Full kitchen"
  // deduped, and the last item falls back to localizedString since
  // localizedStringWithTranslationPreference is absent on it.
  assert.deepEqual(kitchen.captions, ["Full kitchen", "Fallback caption text"]);
});

test("extractMediaTour still returns a stop's name and captions when description is missing", () => {
  const pdp = findPdpPresentation(fx.photoTourDescriptionMissing);
  const out = extractMediaTour(pdp?.mediaTour);
  const exterior = out.stops.find((s) => s.name === "Exterior");
  assert.equal(exterior.name, "Exterior");
  assert.deepEqual(exterior.captions, ["Backyard with hot tub"]);
  assert.ok(!("amenities" in exterior), "missing description must omit amenities, never emit null/[]");
});

test("extractMediaTour returns null when the tour key itself is absent, without throwing", () => {
  const pdp = findPdpPresentation(fx.photoTourKeyAbsent);
  assert.ok(extractMediaTour(pdp?.mediaTour), "mediaTour is present on this fixture");
  assert.equal(extractMediaTour(pdp?.sleepingArrangements), null, "sleepingArrangements is absent");
  assert.equal(extractMediaTour(pdp?.bathroomsTour), null, "bathroomsTour is absent");
  assert.equal(extractMediaTour(undefined), null);
  assert.equal(extractMediaTour(null), null);
});

test("extractMediaTour returns null when stops is an empty array", () => {
  const pdp = findPdpPresentation(fx.photoTourStopsEmpty);
  assert.equal(extractMediaTour(pdp?.bathroomsTour), null);
});

test("extractMediaTour returns null when stops is missing entirely, without throwing", () => {
  const pdp = findPdpPresentation(fx.photoTourStopsMissing);
  assert.doesNotThrow(() => extractMediaTour(pdp?.mediaTour));
  assert.equal(extractMediaTour(pdp?.mediaTour), null);
});

test("extractMediaTour never throws on a garbage or empty input", () => {
  assert.doesNotThrow(() => extractMediaTour({}));
  assert.doesNotThrow(() => extractMediaTour("not an object"));
  assert.doesNotThrow(() => extractMediaTour({ stops: "not an array" }));
  assert.doesNotThrow(() => extractMediaTour({ stops: [null, undefined, 42] }));
});

test("a result with an unusable id still returns everything else it has", () => {
  // Partial output beats all-or-nothing: the layout and price are still worth having
  // even when the id cannot be trusted.
  const out = compactSearchResult(
    {
      demandStayListing: { id: "!!!not-base64!!!", description: { name: { localizedStringWithTranslationPreference: "A Cabin" } } },
      structuredContent: { primaryLine: "4 bedrooms, 5 beds, 3 baths" },
    },
    BASE
  );
  assert.equal(out.name, "A Cabin");
  assert.equal(out.layout, "4 bedrooms, 5 beds, 3 baths");
  assert.ok(!("id" in out));
});
