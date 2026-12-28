package com.trailmark.app.ui

import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.unit.dp
import com.trailmark.app.domain.projectRouteTrace
import com.trailmark.app.ui.theme.SurfaceCanvas
import com.trailmark.app.ui.theme.TrailRust

@Composable
fun RouteTraceCanvas(
    coords: List<List<Double>>,
    latitude: Double,
    modifier: Modifier = Modifier,
) {
    val hasTrace = remember(coords, latitude) {
        projectRouteTrace(coords, latitude, 58f, 44f, 5f) != null
    }
    if (!hasTrace) return

    Spacer(
        modifier = modifier
            .size(width = 58.dp, height = 44.dp)
            .drawWithCache {
                val trace = projectRouteTrace(
                    coords = coords,
                    latitude = latitude,
                    width = size.width,
                    height = size.height,
                    padding = 5.dp.toPx(),
                )
                val path = trace?.let { t ->
                    Path().apply {
                        t.points.forEachIndexed { idx, pt ->
                            if (idx == 0) moveTo(pt.x, pt.y) else lineTo(pt.x, pt.y)
                        }
                    }
                }
                val stroke = Stroke(
                    width = 1.8.dp.toPx(),
                    cap = StrokeCap.Round,
                    join = StrokeJoin.Round,
                )
                val outerR = 4.dp.toPx()
                val innerR = 2.6.dp.toPx()
                onDrawBehind {
                    val t = trace ?: return@onDrawBehind
                    val p = path ?: return@onDrawBehind
                    drawPath(path = p, color = TrailRust, style = stroke)
                    drawCircle(
                        color = SurfaceCanvas,
                        radius = outerR,
                        center = Offset(t.start.x, t.start.y),
                    )
                    drawCircle(
                        color = TrailRust,
                        radius = innerR,
                        center = Offset(t.start.x, t.start.y),
                    )
                }
            },
    )
}
