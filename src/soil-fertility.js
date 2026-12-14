import flask from 'lucide-static/icons/flask-conical.svg?raw';
import leaf from 'lucide-static/icons/leaf.svg?raw';
import layers from 'lucide-static/icons/layers.svg?raw';
import atom from 'lucide-static/icons/atom.svg?raw';
import droplets from 'lucide-static/icons/droplets.svg?raw';
import './app-header.js';
import './soil-fertility.css';

const icons = { ph: flask, organic: leaf, exchange: layers, nutrients: atom, salinity: droplets };

for (const element of document.querySelectorAll('[data-soil-icon]')) {
  element.innerHTML = icons[element.dataset.soilIcon];
}
