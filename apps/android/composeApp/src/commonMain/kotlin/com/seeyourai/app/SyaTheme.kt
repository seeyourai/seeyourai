package com.seeyourai.app

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp

/**
 * The look of the app's own screens (the computer list, connect, can't-reach): the dashboard's, so they
 * do not read as a different app. The values are the ones in src/ui/styles.css: dark is the dashboard's
 * default (near-black page, light text), light is its white page; the brand is the orange to pink pair.
 */
object Sya {
    val brandFrom = Color(0xFFF97316)
    val brandTo = Color(0xFFEC4899)
    val brand = Brush.linearGradient(listOf(brandFrom, brandTo))
    val dim = Color(0xFF888888)

    val dark = darkColorScheme(
        primary = brandFrom, onPrimary = Color.White,
        background = Color(0xFF0A0A0A), onBackground = Color(0xFFE0E0E0),
        surface = Color(0xFF111111), onSurface = Color(0xFFE0E0E0),
        surfaceVariant = Color(0xFF161616), onSurfaceVariant = Color(0xFF888888),
        surfaceContainer = Color(0xFF161616), surfaceContainerHigh = Color(0xFF161616),
        outline = Color(0xFF3A3A3A), outlineVariant = Color(0xFF262626),
        error = Color(0xFFEF4444), onError = Color.White,
    )
    val light = lightColorScheme(
        primary = Color(0xFFEA580C), onPrimary = Color.White,
        background = Color(0xFFF5F5F6), onBackground = Color(0xFF1C1C1F),
        surface = Color.White, onSurface = Color(0xFF1C1C1F),
        surfaceVariant = Color(0xFFEFEFF1), onSurfaceVariant = Color(0xFF5D5D66),
        surfaceContainer = Color.White, surfaceContainerHigh = Color.White,
        outline = Color(0xFFB9B9C2), outlineVariant = Color(0xFFD8D8DE),
        error = Color(0xFFDC2626), onError = Color.White,
    )
}

/** The dashboard's colours for the app's own screens; [dark] follows the page's (App.kt). */
@Composable
fun SyaTheme(dark: Boolean = true, content: @Composable () -> Unit) =
    MaterialTheme(colorScheme = if (dark) Sya.dark else Sya.light, content = content)

