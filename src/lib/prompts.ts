// Prompt UMUM untuk wizard tambah postingan. Sengaja tidak menyebut nama/jenis
// outfit tertentu, jadi bisa dipakai untuk semua postingan tanpa diedit.

/** Prompt try-on di Canva AI (1x generate per postingan). */
export const PROMPT_TRYON = `Virtual try-on. The first image is the model (base photo). Keep her exactly the same: face, sunglasses, pose, hand position, body proportions, height and leg length, mirror, room, lighting and camera angle. Do not make the legs longer or the body slimmer.
Dress her in the clothing items from the other reference images (product photos). Match each product exactly: color, pattern, print, text/logo, cut, length, fit and fabric texture. Use only the products shown; ignore price tags, text, stickers or app interface in the product photos. Replace only what the products cover: each product replaces the matching item in the base photo (hijab, top, bottom, shoes, bag). Any hijab, shoes, bag or other item in the base photo that has no matching product stays exactly as it is (same item, same color, same position). Do not add a bag or accessories that are not in the base photo or the products.
The phone in her hand is an iPhone 15 Pro with a plain matte black case, back facing the mirror, only the square triple-camera module visible, no logo, no text, no picture on the case.
Realistic mirror selfie, portrait 3:4, photorealistic, natural fabric folds, no extra accessories, no text, no watermark.`

/** Prompt upscale di ChatGPT (dari hasil try-on Canva). */
export const PROMPT_UPSCALE = `Upscale foto ini ke resolusi tinggi (portrait 3:4, minimal 1536x2048).
Pertahankan 100% sama: wajah, kacamata hitam, hijab, pose, posisi dan genggaman tangan, proporsi badan, pakaian, warna, motif, tulisan/logo di pakaian, sepatu, tas (kalau ada), latar kamar dan pencahayaan. Jangan menambah atau mengubah apa pun.
Hanya pertajam detail: tekstur kain, jahitan, motif dan tulisan di pakaian tetap persis sama, rambut halus hijab, kulit natural, tepi tajam, tanpa noise, tanpa watermark.
Satu-satunya perubahan: HP di tangan menjadi iPhone 15 Pro memakai casing polos satu warna (hitam doff), bagian belakang HP menghadap cermin, hanya modul 3 kamera persegi di pojok kiri atas yang terlihat. Tanpa logo Apple, tanpa tulisan, tanpa gambar di casing.`

const SAME_AS_IMAGE =
  'Same face, sunglasses, hijab, outfit, colors and room as the image. Soft indoor daylight, photorealistic, smooth.'

const NEG_BASE =
  'walking, dancing, fast motion, shaky camera, fast camera, zoom, face change, morphing, extra fingers, distorted hands, hand touching chest, hand on chest, phone disappearing, changing clothes, flickering, text, watermark'
const NEG_BAG = 'duplicate bag, two bags, bag moving, bag teleporting, objects appearing'
const NEG_NO_BAG = 'bag, handbag, tote bag, adding accessories'

/** Prompt video Gemini: full body, kamera diam. */
export function promptVideoFullBody(hasBag: boolean): string {
  const hand = hasBag
    ? 'Her left hand moves slowly: first rests on the bag strap, then gently touches the edge of her hijab, then moves down along the side of her body (away from her chest) and lightly pinches the bottom hem of her top at the hip with her fingers, pulls it slightly and lets go, then drops relaxed to her side.'
    : 'Her left hand moves slowly: first relaxed at her side, then gently touches the edge of her hijab, then moves down along the side of her body (away from her chest) and lightly pinches the bottom hem of her top at the hip with her fingers, pulls it slightly and lets go, then drops relaxed to her side.'
  const bag = hasBag
    ? ' Only one bag: it stays on her left shoulder in the same position the whole video.'
    : ''
  return `make a video from this image : Realistic full-body mirror selfie video, calm and slow. She keeps the phone in her right hand close to her face the whole time. ${hand} Meanwhile she slowly turns her body from front to a slight three-quarter angle and back to front, shifting her weight to one leg with one knee slightly bent, with a small head tilt. Feet stay in place. Fabric sways naturally.${bag} Static locked camera, no zoom, no cuts. ${SAME_AS_IMAGE}
Negative : ${NEG_BASE}, ${hasBag ? NEG_BAG : NEG_NO_BAG}`
}

/** Prompt video Gemini: medium shot, kamera = HP di tangannya, tilt turun lalu kembali. */
export function promptVideoMedium(hasBag: boolean): string {
  const bag = hasBag
    ? ' Only one bag: it stays on her left shoulder in the same position the whole video, her left hand keeps holding the strap.'
    : ' Her left hand stays relaxed at her side.'
  return `make a video from this image : Realistic mirror selfie video, starting as a medium shot from the waist up. The camera is the phone in her right hand, seen in the mirror: she slowly tilts the phone down to show the bottom part of her outfit, holds for a moment, then slowly tilts it back up and returns to the exact first-frame framing. The view stays at phone height looking slightly down (high angle) and the phone's reflection tilts with it; not a free-floating camera, not a low angle.${bag} Calm and slow, small natural head tilt. ${SAME_AS_IMAGE}
Negative : ${NEG_BASE}, ${hasBag ? NEG_BAG : NEG_NO_BAG}`
}
