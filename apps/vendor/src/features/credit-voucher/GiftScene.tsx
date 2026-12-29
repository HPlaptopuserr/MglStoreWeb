"use client";

import Image from "next/image";
import { useEffect, useRef } from "react";
import styles from "./gift.module.css";

const bursts = [
  { x: 0.13, y: 0.46, start: 0, color: "#ffd454" },
  { x: 0.85, y: 0.38, start: 0.35, color: "#7ae3ff" },
  { x: 0.87, y: 0.54, start: 1.4, color: "#ffd454" },
  { x: 0.16, y: 0.32, start: 1.9, color: "#7ae3ff" },
  { x: 0.1, y: 0.49, start: 3.1, color: "#ffd454" },
  { x: 0.9, y: 0.42, start: 3.6, color: "#ffd454" },
];

function Fireworks() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const ratio = Math.min(2, window.devicePixelRatio);
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    canvas.width = width * ratio;
    canvas.height = height * ratio;
    ctx.scale(ratio, ratio);
    ctx.globalCompositeOperation = "lighter";
    let frame = 0;
    const start = performance.now();
    const draw = (now: number) => {
      const elapsed = (now - start) / 1000;
      ctx.clearRect(0, 0, width, height);
      for (const burst of bursts) {
        const age = motion.matches ? 0.65 - burst.start : elapsed - burst.start;
        if (age < 0 || age > 1.9) continue;
        const radius =
          Math.min(width * 0.16, height * 0.26) * (1 - Math.exp(-age * 3));
        ctx.globalAlpha = Math.min(1, 1.9 - age);
        ctx.strokeStyle = burst.color;
        ctx.fillStyle = "#fff8da";
        for (let i = 0; i < 54; i++) {
          const angle = (i / 54) * Math.PI * 2;
          const length = radius * (0.73 + 0.26 * Math.sin(i * 43));
          const dx = Math.cos(angle) * length;
          const dy = Math.sin(angle) * length;
          const x = width * burst.x;
          const y = height * burst.y + age * age * 7;
          ctx.beginPath();
          ctx.moveTo(x + dx * 0.65, y + dy * 0.65);
          ctx.lineTo(x + dx, y + dy);
          ctx.stroke();
          ctx.fillRect(x + dx, y + dy, 1.8, 1.8);
        }
      }
      if (!motion.matches && elapsed < 5.6) frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, []);
  return <canvas ref={ref} className={styles.fireworks} aria-hidden="true" />;
}

export function GiftScene({ compact = false }: { compact?: boolean }) {
  return (
    <div className={compact ? styles.compact : styles.scene}>
      <Fireworks />
      {!compact && (
        <div className={styles.brand}>
          <Image
            src="/gift/mgl.webp"
            width={38}
            height={38}
            alt="MGL"
            unoptimized
          />
          Store
        </div>
      )}
      {!compact && <h1>Баяр хүргэе!</h1>}
      <p>Шинэ оны мэнд!</p>
      <Image
        className={styles.santa}
        src="/gift/santa.webp"
        width={960}
        height={393}
        alt="Санта цаа бугатай чаргаар нисэж байна"
        priority
        unoptimized
      />
    </div>
  );
}
