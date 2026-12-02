# Ndirande E2E Mapping Portal

An interactive geospatial web mapping portal showcasing drone mapping,
OpenStreetMap data and end-to-end mapping activities in **Ndirande
informal settlement, Blantyre, Malawi**.

The portal brings together drone imagery, mapping areas and
OpenStreetMap data to support visualisation, mapping progress monitoring
and geospatial analysis.

## 🌍 Live map

**Portal:** [Ndirande E2E Mapping
Portal](https://michaelosunga.github.io/blantyre-ndirande-e2e-map/)

**Project location:** Ndirande, Blantyre, Malawi

**HOT Portal plan:** [Ndirande E2E Mapping
Plan](https://portal.hotosm.org/en/plan/f302da17-95ef-4e13-ba03-7b670e5d170f)

## Project overview

The Ndirande E2E Mapping initiative demonstrates an integrated
geospatial workflow that combines drone imagery and OpenStreetMap data
to improve the availability and accessibility of detailed spatial
information.

The workflow includes:

1.  **Fly** -- Drone imagery acquisition over designated mapping areas.
2.  **Publish** -- Publication and accessibility of aerial imagery
    through OpenAerialMap.
3.  **Map** -- Digitisation and mapping of buildings, roads and points
    of interest in OpenStreetMap.
4.  **Visualise** -- Integration of drone imagery and OpenStreetMap
    datasets into an interactive web map.
5.  **Use** -- Making geospatial data accessible for planning, analysis
    and decision-making.

## Map layers

The portal provides the following map overlays:

  -----------------------------------------------------------------------
  Layer                   Source                  Description
  ----------------------- ----------------------- -----------------------
  Drone imagery           OpenAerialMap / HOTOSM  Aerial imagery covering
                          TiTiler                 the Ndirande mapping
                                                  area

  Recent OSM (5,498)      OpenStreetMap /         OpenStreetMap features
                          Overpass API            extracted across the
                                                  drone mapping areas

  Drone mapping AOIs      HOT Portal / local      Outlines of designated
                          GeoJSON                 drone mapping areas
  -----------------------------------------------------------------------

### Basemaps

Users can switch between: - OpenStreetMap - Esri World Imagery

## Mapping area

The mapping area is defined by **11 drone Area of Interest (AOI)
polygons**.

The AOIs are used as the spatial boundary for extracting and organising
OpenStreetMap features.

The approximate geographic extent is:

-   Western longitude: 35.026440
-   Southern latitude: -15.780556
-   Eastern longitude: 35.047994
-   Northern latitude: -15.763192

## OpenStreetMap data

The project uses OpenStreetMap data extracted through the Overpass API.

The current data package reports:

  Dataset                Feature count
  -------------------- ---------------
  Total OSM features             5,498
  Buildings                      5,292
  Roads                            148
  Points of interest                65

*Note: The category counts are reported separately by the data
extraction process and may not sum to the reported total.*

The data is provided in GeoJSON format and organised into separate
datasets for efficient loading and visualisation.

## How it works

The application is a static web mapping application built using
**MapLibre GL JS**. It does not require a front-end framework or a
separate application build process.

The browser loads pre-generated GeoJSON datasets and a manifest file
from the `data/` directory. This approach reduces dependency on live API
requests when visitors open the map.

### Project structure

``` text
blantyre-ndirande-e2e-map/
│
├── index.html
├── app.js
├── styles.css
├── package.json
├── package-lock.json
├── README.md
├── LICENSE
├── .nojekyll
│
├── data/
│   ├── manifest.json
│   ├── drone-aois.geojson
│   ├── buildings.geojson
│   ├── roads.geojson
│   ├── pois.geojson
│   ├── osm-recent.geojson
│   ├── chatmap-infrastructure.geojson
│   └── chatmap-intersections.geojson
│
├── scripts/
│   ├── build-data.mjs
│   └── check-data.mjs
│
└── .github/
```

## Run locally

### Requirements

-   Node.js 18 or later
-   npm
-   An internet connection for external basemaps and imagery

### 1. Clone the repository

``` bash
git clone https://github.com/michaelosunga/blantyre-ndirande-e2e-map.git
```

### 2. Navigate to the project directory

``` bash
cd blantyre-ndirande-e2e-map
```

### 3. Install dependencies

``` bash
npm install
```

### 4. Start the local web server

``` bash
npm run serve
```

Open the application in your browser:

``` text
http://localhost:8000
```

### Data validation

To validate the existing GeoJSON datasets and manifest:

``` bash
npm run check:data
```

The data extraction script is available for rebuilding datasets:

``` bash
npm run build:data
```

**Important:** Review the imagery configuration in `data/manifest.json`
after rebuilding. The Ndirande imagery configuration should be preserved
and verified before publishing updated data.

## Deployment

The portal is designed for hosting through **GitHub Pages**.

Repository:

<https://github.com/michaelosunga/blantyre-ndirande-e2e-map>

Deployment configuration:

-   Hosting: GitHub Pages
-   Branch: `main`
-   Directory: `/ (root)`

Once GitHub Pages is enabled, the portal is accessible at:

<https://michaelosunga.github.io/blantyre-ndirande-e2e-map/>

The application reads static data committed to the repository. Data
updates can be generated locally, validated and committed to GitHub for
redeployment.

## Technology stack

  Technology       Purpose
  ---------------- -----------------------------------------
  MapLibre GL JS   Interactive web mapping
  GeoJSON          Spatial data storage and exchange
  OpenStreetMap    Buildings, roads and points of interest
  Overpass API     OpenStreetMap data extraction
  OpenAerialMap    Drone imagery discovery and access
  HOTOSM TiTiler   Raster imagery tile delivery
  GitHub           Source code version control
  GitHub Pages     Static web hosting
  Node.js          Data processing and validation

## Data sources and attribution

The portal uses data and services from the following sources:

-   [OpenStreetMap](https://www.openstreetmap.org/) -- © OpenStreetMap
    contributors, licensed under the Open Database License (ODbL).
-   [OpenAerialMap](https://openaerialmap.org/) -- Open aerial imagery.
-   [HOTOSM](https://www.hotosm.org/) -- Open mapping tools, services
    and project coordination.
-   [HOT Portal](https://portal.hotosm.org/) -- Mapping project
    reference and drone mapping areas.
-   [Overpass API](https://overpass-api.de/) -- OpenStreetMap data
    querying.
-   [Esri World Imagery](https://www.arcgis.com/) -- Satellite imagery
    basemap.

Imagery and third-party datasets remain subject to their respective
licensing and attribution requirements.

## Open source

This project is maintained as an open geospatial mapping resource. The
source code is available through the GitHub repository.

Contributions, reuse and further development are welcome, subject to the
applicable data and software licences.

## License

The application source code is distributed under the MIT License.
OpenStreetMap data, aerial imagery and other third-party datasets remain
subject to their respective licences and terms of use.
