# Coastline Drift

Lofi atmosferli, sonsuz sahil yolunda **2.5D (pseudo-3D, OutRun üslubu)** sürüş təcrübəsi.
Tam **statik** sayt — backend, API, WebSocket, Node server yoxdur. Yalnız HTML + CSS + JavaScript
və hazır WebP assetləri.

## Nə var?

- **Sonsuz yol** — 60 km uzunluğunda, harmonikaların cəmi ilə qurulmuş qapalı döngə.
  Riyazi olaraq dikişsizdir (loop uzunluğunun harmonikaları), ona görə min illər sürsən də
  heç bir "tikiş" görməzsən.
- **Real perspektiv** — gediş zolağı, qaya kəsiyi və sahil bir pinhole kamera vasitəsilə
  proyeksiya olunur, uzaqdan yaxına boyanır. Qaya üzləri arxadakı yolu düzgün örtür.
- **Relyef** — sağda Sakit okean, solda qayalıq; hər ikisi prosessual olaraq dəyişir.
- **Sprite mənzərə** — sənin verdiyin şəkillərdən kəsilmiş 60+ element: palma, sidr, şam,
  kollar, qayalar, dirəklər, yol nişanları, mühafizə relsləri.
- **4 maşın** — hər biri 4 rakursda (arxadan, sola, sağa, əyləc işıqları ilə).
- **Canlı musiqi** — heç bir audio fayl yoxdur; lofi loop (e-piano, yumşaq baraban, vinil
  xırıltısı) brauzerin Web Audio API-si ilə real vaxtda sintez olunur. Mühərrik və külək səsi də
  sintez olunur.
- **Chill fizika** — sürətlənmə (ən çoxu ~141 km/s), yumşaq əyləc, sükan. Məqsəd yarış deyil:
  döngələrdə mərkəzdənqaçma qüvvəsi maşını yumşaq şəkildə yana çəkir, sən isə sadəcə düzəldirsən.

## İdarəetmə

| Düymə | Hərəkət |
|---|---|
| `↑` / `W` | yumşaq sürətlənmə |
| `↓` / `S` | əyləc |
| `←` / `→` / `A` / `D` | sükan |
| `Esc` | pauza |
| `M` | musiqi susdur / aç |
| `H` | HUD gizlət (foto rejimi) |

Mobil cihazda ekranda toxunma düymələri avtomatik görünür.

## Bütün ekranlar eyni URL-də

Saytda **heç bir router yoxdur**: `history.pushState`, hash, `location` dəyişikliyi istifadə
edilmir. Bütün menyular (Qaraj, Tənzimləmə, Necə oynanır, Pauza) canvas üzərində overlay-dir —
ünvan sətri həmişə olduğu kimi qalır. `index.html` tək giriş nöqtəsidir.

## Struktur

```
index.html                 tək səhifə, bütün ekranlar burada
assets/
  css/style.css            görünüş, film effektləri, HUD, panellər
  js/main.js               ekranlar, input, əsas dövr
  js/world.js              yolun riyaziyyatı, relyef, mənzərə generatoru
  js/renderer.js           2.5D proyeksiya, boyama keçidi, sprite-lər
  js/game.js               fizika, kamera, statistika
  js/audio.js              Web Audio sintezi (musiqi + mühərrik)
  js/assets.js             şəkil manifesti və yükləyici
  img/cars/*.webp          16 maşın sprite-i (şəffaf)
  img/props/*.webp         64 mənzərə elementi (şəffaf)
  img/bg/*.webp            boyalı səma/dəniz fonu
  img/grain.png            film dənəsi
render.yaml                Render Static Site üçün
```

## Render.com-da deploy

Layihə **yalnız Render Static Site** üçün hazırlanıb — build addımı yoxdur, server yoxdur.

1. Render → **New → Static Site** → GitHub repo-nu seç (`guyu6821-gif/lofi`).
2. **Build Command**: boş burax (və ya `echo no-build`).
3. **Publish Directory**: `.`
4. Deploy. Sayt birbaşa `*.onrender.com` ünvanında açılır.

`render.yaml` da repoda var — Render onu avtomatik oxuyur, ona görə əl ilə konfiqurasiya
lazım deyil. Custom domain və HTTPS Render panelindən əlavə olunur; sayt tam statik
olduğu üçün heç bir əlavə ayar tələb etmir.

## Texniki qeydlər

- Node.js, Express, API, WebSocket, Socket.IO — **heç biri yoxdur**.
- Xarici asılılıq: yalnız Google Fonts (Fraunces + Inter). Şrift yüklənməsə sistem şriftinə düşür.
- Bütün assetlər lokal `assets/` qovluğundan gəlir; oyun vəziyyəti `localStorage`-da saxlanılır.
- `prefers-reduced-motion` dəstəklənir (animasiyalar söndürülür).
