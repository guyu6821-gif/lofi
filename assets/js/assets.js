/* ==========================================================================
   assets.js — image manifest + loader
   ========================================================================== */

const CARS = ['silver', 'red', 'teal', 'cream'];
const VIEWS = ['straight', 'turnL', 'turnR', 'brake'];

const PROPS = [
  // cliff side
  'tree-cedar', 'tree-pine', 'tree-pines-small',
  'rock-outcrop', 'rock-outcrop-tall', 'boulder-gray', 'rock-moss-a', 'rock-moss-b',
  'bush-round', 'bush-wide', 'grass-a', 'grass-b', 'pebbles', 'rock-small', 'cliff-ledge',
  // sea side
  'palm-tall', 'palm-a', 'palm-b', 'palm-c', 'rock-gray',
  // roadside furniture
  'pole-a', 'pole-b', 'pole-c', 'pole-d', 'pole-tr-a', 'pole-tr-b', 'pole-lean',
  'sign-winding', 'sign-50', 'sign-cars', 'sign-curve-r', 'sign-warn',
  'sign-diamond-a', 'sign-diamond-b', 'sign-rusty',
];

export const CAR_INFO = {
  silver: { name: 'Carrera Cabrio',  tag: '1989 · silver',  swatch: '#cfc4c0' },
  red:    { name: 'Hatch 16v',       tag: '1987 · coral',   swatch: '#c4553f' },
  teal:   { name: 'Mini Estate',     tag: '1985 · seafoam', swatch: '#5fa8a4' },
  cream:  { name: 'Benz 240D',       tag: '1982 · ivory',   swatch: '#e2d3ae' },
};

export const CAR_ORDER = CARS;

function loadImage(src) {
  return new Promise((resolve) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

export async function loadArt(onProgress) {
  const jobs = [];
  const propTotal = PROPS.length + CARS.length * VIEWS.length + 2;
  let done = 0;

  const props = {};
  PROPS.forEach((key) => {
    jobs.push(
      loadImage(`/assets/img/props/${key}.webp`).then((img) => {
        props[key] = img;
        onProgress && onProgress(++done / propTotal);
      })
    );
  });

  const cars = {};
  CARS.forEach((color) => {
    cars[color] = {};
    VIEWS.forEach((view) => {
      jobs.push(
        loadImage(`/assets/img/cars/${color}-${view}.webp`).then((img) => {
          cars[color][view] = img;
          onProgress && onProgress(++done / propTotal);
        })
      );
    });
  });

  const bg = {};
  ['coast-hero', 'sea-mood'].forEach((key) => {
    jobs.push(
      loadImage(`/assets/img/bg/${key}.webp`).then((img) => {
        bg[key] = img;
        onProgress && onProgress(++done / propTotal);
      })
    );
  });

  await Promise.all(jobs);
  return { props, cars, bg };
}
