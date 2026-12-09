// Tipe untuk api/_carousel-layout.js (dipakai dari src/ lewat import relatif).
export const W: number
export const H: number
export const WATERMARK: string
export interface CarouselLabel {
  text: string
  x: number
  y: number
  size: number
  color: 'white' | 'black'
  align?: 'center' | 'left'
  font?: 'serif'
  weight?: number
  plain?: boolean
}
export function labelFont(l: CarouselLabel): string
export function carouselLabels(input: { hook: string; lines: string[]; account?: string }): CarouselLabel[][]
type Ctx = CanvasRenderingContext2D
type Img = CanvasImageSource & { width: number; height: number }
export function drawImageCoverBlur(ctx: Ctx, img: Img): void
export function drawLabel(ctx: Ctx, l: CarouselLabel): void
