import { useEffect, useMemo } from 'react';
import { Image, StyleSheet, useWindowDimensions, View } from 'react-native';
import {
  Canvas,
  createPicture,
  PaintStyle,
  Picture,
  Skia,
  SkPaint,
  SkPicture,
} from '@shopify/react-native-skia';
import { useSharedValue } from 'react-native-reanimated';

const MENU_STORM_BG = require('../../assets/menu_storm_bg.jpg');

interface BackdropPaints {
  grid: SkPaint;
  gridBold: SkPaint;
  ring: SkPaint;
  sweep: SkPaint;
  cloud: SkPaint;
  contrail: SkPaint;
  jet: SkPaint;
  pip: SkPaint;
  bracket: SkPaint;
}

let cached: BackdropPaints | null = null;

function makePaint(color: string, stroke = 0, alpha = 1): SkPaint {
  const p = Skia.Paint();
  p.setAntiAlias(true);
  p.setColor(Skia.Color(color));
  if (stroke > 0) {
    p.setStyle(PaintStyle.Stroke);
    p.setStrokeWidth(stroke);
  }
  p.setAlphaf(alpha);
  return p;
}

function getPaints(): BackdropPaints {
  if (cached) return cached;
  cached = {
    grid: makePaint('#00e5ff', 1, 0.055),
    gridBold: makePaint('#00e5ff', 1, 0.11),
    ring: makePaint('#00e5ff', 1, 0.08),
    sweep: makePaint('#00f5d4', 1.5, 0.16),
    cloud: makePaint('#7dd3fc', 0, 0.045),
    contrail: makePaint('#00e5ff', 1.5, 0.14),
    jet: makePaint('#38bdf8', 0, 0.22),
    pip: makePaint('#ffd23f', 0, 0.35),
    bracket: makePaint('#00e5ff', 1.5, 0.28),
  };
  return cached;
}

/**
 * Animated tactical radar & high-altitude sky backdrop for the main menu.
 */
export function MenuBackdrop() {
  const { width, height } = useWindowDimensions();
  const emptyPic = useMemo(() => createPicture(() => {}, { width: 1, height: 1 }), []);
  const picture = useSharedValue<SkPicture>(emptyPic);

  useEffect(() => {
    if (width <= 0 || height <= 0) return;
    let alive = true;
    const p = getPaints();
    const t0 = performance.now();
    let lastDraw = 0;
    let rafId = 0;

    const tick = (now: number) => {
      if (!alive) return;
      // 20 FPS is plenty for the ambient radar sweep over the stormy sky/ocean
      if (now - lastDraw >= 50) {
        lastDraw = now;
        const t = (now - t0) / 1000;
        const pic = createPicture(
          (canvas) => {
            // Subtle tactical grid
            const step = 48;
            for (let x = 0; x < width; x += step) {
              canvas.drawLine(x, 0, x, height, (x / step) % 4 === 0 ? p.gridBold : p.grid);
            }
            for (let y = 0; y < height; y += step) {
              canvas.drawLine(0, y, width, y, (y / step) % 4 === 0 ? p.gridBold : p.grid);
            }

            // Concentric radar rings centered behind hero area
            const rcx = width * 0.5;
            const rcy = height * 0.42;
            const maxR = Math.min(width, height) * 0.58;
            for (let i = 1; i <= 4; i++) {
              canvas.drawCircle(rcx, rcy, (maxR * i) / 4, p.ring);
            }

            // Rotating radar sweep beam
            const sweepAngle = t * 0.45;
            canvas.drawLine(
              rcx,
              rcy,
              rcx + Math.cos(sweepAngle) * maxR,
              rcy + Math.sin(sweepAngle) * maxR,
              p.sweep,
            );

            // Subtle radar target blips
            for (let bi = 0; bi < 3; bi++) {
              const ba = bi * 2.1 + 0.4;
              const br = maxR * (0.35 + bi * 0.22);
              const bx = rcx + Math.cos(ba) * br;
              const by = rcy + Math.sin(ba) * br;
              const pulse = 0.2 + 0.25 * Math.max(0, Math.sin(t * 2.5 - bi));
              p.pip.setAlphaf(pulse);
              canvas.drawCircle(bx, by, 3, p.pip);
            }

            // Distant patrol jet flyby with contrail
            const jetSpan = width + 220;
            const jx = ((t * 44) % jetSpan) - 110;
            const jy = height * 0.19 + Math.sin(t * 0.5) * 12;
            canvas.drawLine(jx - 75, jy - 2.5, jx - 8, jy - 2.5, p.contrail);
            canvas.drawLine(jx - 75, jy + 2.5, jx - 8, jy + 2.5, p.contrail);
            const jetPath = Skia.Path.MakeFromSVGString(
              `M ${jx + 9} ${jy} L ${jx - 5} ${jy - 6} L ${jx - 2} ${jy} L ${jx - 5} ${jy + 6} Z`,
            );
            if (jetPath) canvas.drawPath(jetPath, p.jet);

            // Outer HUD ruler ticks on left & right edges + corner brackets
            const pad = 10;
            const len = 18;
            const rMidY = height * 0.5;
            for (let ry = -60; ry <= 60; ry += 10) {
              const tw = ry % 30 === 0 ? 8 : 4;
              canvas.drawLine(pad, rMidY + ry, pad + tw, rMidY + ry, p.bracket);
              canvas.drawLine(width - pad, rMidY + ry, width - pad - tw, rMidY + ry, p.bracket);
            }
            canvas.drawLine(pad, pad, pad + len, pad, p.bracket);
            canvas.drawLine(pad, pad, pad, pad + len, p.bracket);
            canvas.drawLine(width - pad, pad, width - pad - len, pad, p.bracket);
            canvas.drawLine(width - pad, pad, width - pad, pad + len, p.bracket);
            canvas.drawLine(pad, height - pad, pad + len, height - pad, p.bracket);
            canvas.drawLine(pad, height - pad, pad, height - pad - len, p.bracket);
            canvas.drawLine(width - pad, height - pad, width - pad - len, height - pad, p.bracket);
            canvas.drawLine(width - pad, height - pad, width - pad, height - pad - len, p.bracket);
          },
          { width, height },
        );
        picture.value = pic;
      }
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => {
      alive = false;
      cancelAnimationFrame(rafId);
    };
  }, [width, height, picture]);

  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      <Image source={MENU_STORM_BG} style={StyleSheet.absoluteFill} resizeMode="cover" />
      <View style={styles.scrim} />
      <Canvas style={StyleSheet.absoluteFill}>
        <Picture picture={picture} />
      </Canvas>
    </View>
  );
}

const styles = StyleSheet.create({
  scrim: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(3, 10, 20, 0.34)',
  },
});
