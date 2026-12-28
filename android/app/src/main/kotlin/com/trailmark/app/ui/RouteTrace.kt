package com.trailmark.app.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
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
    val valid = remember(coords) { coords.size >= 2 }
    if (!valid) return

    Canvas(modifier = modifier.size(width = 58.dp, height = 44.dp)) {
        val trace = projectRouteTrace(
            coords = coords,
            latitude = latitude,
            width = size.width,
            height = size.height,
            padding = 5.dp.toPx(),
        ) ?: return@Canvas

        val path = Path().apply {
            trace.points.forEachIndexed { idx, pt ->
                if (idx == 0) moveTo(pt.x, pt.y) else lineTo(pt.x, pt.y)
            }
        }
        drawPath(
            path = path,
            color = TrailRust,
            style = Stroke(
                width = 1.8.dp.toPx(),
                cap = StrokeCap.Round,
                join = StrokeJoin.Round,
            ),
        )
        drawCircle(
            color = SurfaceCanvas,
            radius = 4.dp.toPx(),
            center = Offset(trace.start.x, trace.start.y),
        )
        drawCircle(
            color = TrailRust,
            radius = 2.6.dp.toPx(),
            center = Offset(trace.start.x, trace.start.y),
        )
    }
}
