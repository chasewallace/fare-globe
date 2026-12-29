// Stand-in for h3-js (Audit 3, 2.7): only globe.gl's hexagon layers use it, and Antipode has none.
const unused = () => {
  throw new Error("stubbed out");
};
export { unused as latLngToCell, unused as cellToLatLng, unused as cellToBoundary, unused as polygonToCells };
