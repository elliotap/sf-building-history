# sf-building-history

History of SF's Building Footprint

A 3D map of San Francisco's buildings, colored by when they were built. Drag the
timeline to see what is left from any year since 1850, click a building for its
details and historical pictures and records, and add your own observations to it.

## Run it

```bash
npm install
npm run dev
```

Then open http://localhost:5174. The built map data is in `public/data`, so
nothing else is needed.

## Observations

Select a building or landmark to add a note, a photo, or both, with an optional
year and source. Buildings that have some are marked with a blue dot.

They are saved in `observations/observations.db`, a SQLite file that isn't in
version control. **Back it up:** nothing can rebuild it. Set `OBSERVATIONS_DIR`
to keep it somewhere else. Each building has a permanent id, so observations
stay in place when the map data is rebuilt.

There are no accounts. Everyone who opens the map sees every observation, and
only the browser that added one can remove it. Photos are shrunk before they are
sent, which also removes any location stored inside them.

## Pictures and records

A building's panel can show:

- **Aerial photos** of its site in 1938 and 1948, with the building outlined.
  They cover the whole city except Treasure Island.
- **Photos and measured drawings** from the federal Historic American Buildings
  Survey, and dated pictures from Wikimedia Commons up to 1977.
- **Records:** the city's 1976 survey cards, which each have a photo; later
  survey forms and reports; landmark and National Register files; historic
  districts; and neighborhood studies.

Nothing is copied. Pictures load from the archive that keeps them, and records
link to it. `scripts/build-records.mjs` matches them to buildings by lot. A lot
with more than eight buildings is left out, because its records could be about
any of them. An item older than the building is marked as showing or describing
an earlier one on the site.

Photos and drawings are placed by hand. `scripts/federal-survey.json` says which
building each federal survey is about, and `scripts/commons-places.json` does
the same for Wikimedia Commons, leaving out portraits, distant views and
earlier buildings on other streets. Add to those files to place more.

These archives are also worth searching, but aren't used here:
[OpenSFHistory](https://opensfhistory.org) and the San Francisco Public
Library's [digital collections](https://digitalsf.org) ask automated tools not
to collect from them, so that needs their permission.

## Rebuild the data

```bash
brew install gdal
npm run data          # the map
npm run data:records  # the pictures and records
```

This downloads about 450 MB into `data/raw`. The map data takes a minute or two; the
pictures and records take longer, because Wikimedia asks scripts to make one
request at a time. Add `-- --verbose` to `npm run data:build` to list the
heights it refused.
`npm run data:fetch -- --force` replaces files that are already there.

## Where the data comes from

| Dataset | Used for | License |
| --- | --- | --- |
| [Building Footprints](https://data.sf.gov/d/ynuv-fyni) | Outlines and LiDAR heights, surveyed in 2010 | PDDL (public domain) |
| [Assessor Secured Property Tax Rolls](https://data.sf.gov/d/wv5m-vpq2) | Year built, stories, use | PDDL |
| [Parcels](https://data.sf.gov/d/acdm-wktn) | Addresses and lot outlines | PDDL |
| [Building Permits](https://data.sf.gov/d/i98e-djp9) | Dates of demolitions and new buildings since 2010 | PDDL |
| [OpenStreetMap](https://www.openstreetmap.org/copyright) | Newer buildings, tower heights | ODbL |
| [Microsoft building footprints](https://github.com/microsoft/GlobalMLBuildingFootprints) | Checking whether a building still exists; some missing heights | ODbL |
| [Historic Resource Status](https://data.sf.gov/d/3tsw-4idn) | Year built where the assessor has none | PDDL |
| Planning Department surveys of [South Mission](https://sfplanninggis.org/arcgiswa/rest/services/Preservation/SMission/MapServer), [Inner Mission North](https://sfplanninggis.org/arcgiswa/rest/services/Preservation/IMN/MapServer), [South of Market](https://sfplanninggis.org/arcgiswa/rest/services/Preservation/SoMa/MapServer) and [Showplace Square](https://sfplanninggis.org/arcgiswa/rest/services/Preservation/Showplace/MapServer) | Researched build years | None stated |
| [Historic Context Statements](https://data.sf.gov/d/43um-8u7u) | Researched build years | PDDL |
| Energy reports for [city](https://data.sf.gov/d/bfhx-j6n5) and [private](https://data.sf.gov/d/96ck-qcfe) buildings | Year built where the assessor has none | PDDL |
| [Presidio landmark nomination](https://npgallery.nps.gov/NRHP/GetAsset/NHLS/66000232_text), 1992 | Year built, by Army building number | Federal document |
| [Landmarks](https://data.sf.gov/d/rzic-39gi) | Names, dates, architects, descriptions | None stated |
| [Areas burned in 1906](https://data.sf.gov/d/ff3a-iqhv) | Holding back undated buildings until after the fire | None stated |
| [Analysis Neighborhoods](https://data.sf.gov/d/j2bu-swwd) | Labels and the city outline | PDDL |
| [Aerial photos](https://sfplanninggis.org/1938/) by Harrison Ryker, 1938 and 1948 | Pictures of each site, loaded live from the city | None stated |
| [Historic American Buildings Survey](https://www.loc.gov/pictures/collection/hh/), through [Wikimedia Commons](https://commons.wikimedia.org) | Photos and drawings, loaded live | Public domain |
| [Wikimedia Commons](https://commons.wikimedia.org) and [Wikidata](https://www.wikidata.org) | Other old pictures, loaded live | Given with each picture |
| Planning Department [survey and evaluation records](https://sfplanninggis.org/arcgiswa/rest/services/Preservation) | Links to survey cards, forms, reports and districts | None stated |
| [OpenFreeMap](https://openfreemap.org) | Streets, parks and water, loaded live | OpenStreetMap, ODbL |

The merged building data in `public/data` is therefore under the ODbL; see
[LICENSE.txt](public/data/LICENSE.txt). The code keeps this project's own license.

## How the sources are combined

The city's survey is the base, because build years are tied to its parcel
numbers. `scripts/patch-osm.mjs` then changes it in four ways:

1. **Rebuilt sites.** Where the assessor or a permit says a lot was built on
   after 2010, OpenStreetMap's outline and height are used. If it has nothing
   new there, the shape is estimated from the lot, floor area and stories.
2. **Demolitions.** A building ends in the year of its demolition permit if
   OpenStreetMap or Microsoft no longer shows it. On lots with more than eight
   buildings, both have to agree.
3. **Heights.** The survey gives a median height, which flattens a tower on a
   wide base. OpenStreetMap's height is used instead, but never above the
   survey's own maximum: some heights in OpenStreetMap are really elevations
   above sea level.
4. **Missing buildings.** Those only OpenStreetMap has are added.

A building in neither newer source, and without a permit, stays on the map with
a note that it may have been demolished.

## How the gaps in the dates are filled

The assessor doesn't date public land or campuses, which pay no property tax,
and files buildings of unknown age under 1900. This project treats that 1900 as
no date at all. If the 2025 roll or the Planning Department's parcel records
have since corrected it, that year is used. Otherwise
`scripts/dates.mjs` tries these in order, and a building's details name the one used:

1. Published histories of well-known and campus buildings, listed with their
   sources in `scripts/known-years.json`. Add to that file to date more.
2. The Army's inventory of the Presidio, where street numbers are still the old
   building numbers.
3. The Planning Department's field surveys, which traced buildings through water
   connections and fire-insurance maps, then its historic context statements.
4. The city's energy reports, the assessor's records matched by location, then
   owners' energy reports.
5. OpenStreetMap's own start dates.

Sources 3 and 4 only date the main building on a small lot.

## What to know about the dates

- **Only survivors appear.** Buildings demolished before the 2010 survey aren't
  in the data, so an early year shows what is left from it, not the city as it was.
- **About 10% have no date.** They are gray, and shown in every year they could
  have stood: from 2010 if the survey doesn't have them, from 1937 on Treasure
  Island, from 1906 inside the area burned that year, and otherwise from the
  start, which is too early for some. Most are the
  assessor's 1900s. Where the Planning Department looked into those, about nine in
  ten turned out to be older than 1906.
- **Round years are estimates.** 1880, 1885, 1890 and 1895 are all overstated.
- **Some buildings newer than 2010 are estimates.** Selecting one says so.
- **Added buildings often have no date.** The assessor's year is only used when
  the building is the only one on its lot.
- **A new build year isn't always a new building.** The assessor's date can
  reflect a major renovation.

## Deploying

```bash
npm run build
npm start
```

This serves the site and its observations at http://localhost:4174. Set `PORT`
and `HOST` to change that. The server needs a disk that lasts between deploys.
Before opening it to the public, add sign-in or moderation and a limit on how
often someone can post, because anyone who can reach it can add to the map.

`dist` also works on a static host that supports HTTP range requests, but
without observations.
