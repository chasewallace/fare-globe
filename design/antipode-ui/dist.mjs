
import { geoDistance } from 'd3-geo';
const ANT=[103.0,-38.9], DC=[-77.04,38.9];
const C={Montreal:[-73.6,45.5,97],'Punta Cana':[-68.4,18.6,148],'Mexico City':[-99.1,19.4,231],Bogota:[-74.1,4.7,264],Reykjavik:[-21.9,64.1,289],Lisbon:[-9.1,38.7,412],Istanbul:[28.8,41,688],Cairo:[31.4,30.1,698],Nairobi:[36.9,-1.3,1088],Dubai:[55.4,25.3,774],Mumbai:[72.9,19.1,988],Delhi:[77.1,28.6,1010],Bangkok:[100.7,13.7,1012],Singapore:[103.99,1.36,1086],Jakarta:[106.7,-6.1,1198],Bali:[115.2,-8.7,1432],Perth:[115.97,-31.9,0],Adelaide:[138.5,-34.9,1596],Melbourne:[144.8,-37.7,1480],Sydney:[151.2,-33.9,1342],Johannesburg:[28.2,-26.1,998],Mauritius:[57.7,-20.4,1250],Tokyo:[139.8,35.5,889],Manila:[121,14.5,1148],Santiago:[-70.8,-33.4,688],Auckland:[174.8,-37,1488],Colombo:[79.9,7.2,1150]};
const km=p=>Math.round(geoDistance([p[0],p[1]],ANT)*6371);
console.log('DC->ant',Math.round(geoDistance(DC,ANT)*6371));
for(const [k,v] of Object.entries(C)) console.log(k,km(v),v[2]);

