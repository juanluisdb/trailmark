package com.trailmark.app.map

enum class MapViewMode(val label: String) {
    MAP("Map"),
    TOPO("Topo"),
    SATELLITE("Satellite"),
}

object MapSources {
    const val OPENFREEMAP_STYLE_URL = "https://tiles.openfreemap.org/styles/liberty"
    const val EOX_SATELLITE_TILES =
        "https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2024_3857/default/g/{z}/{y}/{x}.jpg"
    const val TERRARIUM_DEM_TILES =
        "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"

    fun regionalTopoTileUrl(baseUrl: String): String =
        "${baseUrl.trimEnd('/')}/api/v1/tiles/topo/{z}/{x}/{y}"

    fun regionalSatelliteTileUrl(baseUrl: String): String =
        "${baseUrl.trimEnd('/')}/api/v1/tiles/satellite/{z}/{x}/{y}"
}
