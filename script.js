// Configuration de la carte
let map;
let markerClusterGroup;
let allRestaurants = [];
let filteredRestaurants = [];
let regions = new Set();
let isDataLoaded = false;

// Couleurs pour les différentes notes - Palette intuitive du vert au rouge
const noteColors = {
    'Très satisfaisant': '#0d6efd',      // Bleu - Excellent
    'Satisfaisant': '#28a745',           // Vert - Bon
    'A améliorer': '#ffc107',            // Jaune - Attention (sans accent dans le CSV)
    'À corriger de manière urgente': '#dc3545'  // Rouge - Problématique
};

// Classes CSS pour les notes
const noteClasses = {
    'Très satisfaisant': 'note-tres-satisfaisant',
    'Satisfaisant': 'note-satisfaisant',
    'A améliorer': 'note-a-ameliorer',   // Sans accent pour correspondre au CSV
    'À corriger de manière urgente': 'note-a-corriger'
};

// Configuration du clustering
const clusterConfig = {
    spiderfyOnMaxZoom: true,
    showCoverageOnHover: false,
    zoomToBoundsOnClick: true,
    chunkedLoading: true,
    // Configuration plus intelligente du clustering
    disableClusteringAtZoom: 15, // Pas de clustering au zoom maximum
    maxClusterRadius: function(zoom) {
        // Clustering adaptatif selon le zoom
        if (zoom <= 8) return 100;  // Zoom très faible : clustering large
        if (zoom <= 10) return 60;  // Zoom faible : clustering moyen
        if (zoom <= 12) return 40;  // Zoom moyen : clustering fin
        if (zoom <= 14) return 25;  // Zoom élevé : clustering très fin
        return 15; // Zoom très élevé : clustering minimal
    },
    // Seuil minimum pour créer un cluster (au lieu de 2 par défaut)
    minClusterSize: 5
};

// Initialisation de la carte
function initMap() {
    // Centrer sur la France
    map = L.map('map', {
        // Optimisations mobiles
        tap: true,
        touchZoom: true,
        doubleClickZoom: true,
        scrollWheelZoom: true,
        boxZoom: true,
        keyboard: true,
        dragging: true,
        // Désactiver le zoom avec les gestes à deux doigts sur mobile
        zoomControl: true,
        attributionControl: true
    }).setView([46.2276, 2.2137], 6);

    // Ajouter les tuiles OpenStreetMap
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '© OpenStreetMap contributors',
        // Optimisations pour mobile
        maxZoom: 18,
        minZoom: 3
    }).addTo(map);

    // Initialiser le groupe de clustering
    markerClusterGroup = L.markerClusterGroup(clusterConfig);
    map.addLayer(markerClusterGroup);

    // Optimisations tactiles
    map.getContainer().style.touchAction = 'manipulation';
}

// Charger et parser le fichier CSV depuis l'API data.gouv.fr
function loadCSVData() {
    updateLoadingStatus('Chargement des données depuis data.gouv.fr...');

    Papa.parse('https://www.data.gouv.fr/api/1/datasets/r/fdfabe62-a581-41a1-998f-73fc53da3398', {
        download: true,
        header: true,
        delimiter: ';',
        chunk: function(results, parser) {
            // Traitement par chunks pour éviter de bloquer l'interface
            processChunk(results.data);
        },
        complete: function(results) {
            console.log('Données CSV chargées depuis data.gouv.fr:', allRestaurants.length, 'restaurants');
            isDataLoaded = true;
            populateRegionFilter();
            updateStats();
            applyFilters();
            updateLoadingStatus('');
        },
        error: function(error) {
            console.error('Erreur lors du chargement du CSV depuis data.gouv.fr:', error);
            updateLoadingStatus('Erreur de chargement');

            // Message d'erreur plus informatif
            const errorMessage = `
                Erreur lors du chargement des données depuis data.gouv.fr.

                Causes possibles :
                • Problème de connexion internet
                • API data.gouv.fr temporairement indisponible
                • Restrictions CORS (essayez de servir via HTTPS)

                Veuillez réessayer dans quelques instants.
            `;

            alert(errorMessage);
        }
    });
}

// Traiter un chunk de données
function processChunk(chunkData) {
    const validRestaurants = chunkData.filter(restaurant => {
        return restaurant.geores &&
               restaurant.geores.trim() !== '' &&
               restaurant.APP_Libelle_etablissement &&
               restaurant.Synthese_eval_sanit &&
               restaurant.reg_name; // S'assurer qu'on a la région
    }).map(restaurant => {
        // Parser les coordonnées GPS
        const coords = restaurant.geores.split(',');
        const lat = parseFloat(coords[0]);
        const lng = parseFloat(coords[1]);

        // Vérifier que les coordonnées sont valides
        if (isNaN(lat) || isNaN(lng)) return null;

        // Formater la date
        const dateInspection = new Date(restaurant.Date_inspection);
        const formattedDate = dateInspection.toLocaleDateString('fr-FR', {
            year: 'numeric',
            month: 'long',
            day: 'numeric'
        });

        // Ajouter la région à notre set
        regions.add(restaurant.reg_name);

        return {
            name: restaurant.APP_Libelle_etablissement,
            address: restaurant.Adresse_2_UA,
            postalCode: restaurant.Code_postal,
            city: restaurant.Libelle_commune,
            lat: lat,
            lng: lng,
            note: restaurant.Synthese_eval_sanit,
            date: formattedDate,
            activity: restaurant.APP_Libelle_activite_etablissement,
            region: restaurant.reg_name
        };
    }).filter(restaurant => restaurant !== null);

    allRestaurants.push(...validRestaurants);

    // Mettre à jour le statut de chargement
    updateLoadingStatus(`Chargement... ${allRestaurants.length} restaurants`);
}

// Remplir le filtre des régions
function populateRegionFilter() {
    const regionFilter = document.getElementById('regionFilter');
    regionFilter.innerHTML = '<option value="all">Toutes les régions</option>';

    Array.from(regions).sort().forEach(region => {
        const option = document.createElement('option');
        option.value = region;
        option.textContent = region;
        regionFilter.appendChild(option);
    });
}

// Appliquer tous les filtres
function applyFilters() {
    if (!isDataLoaded) return;

    const searchTerm = document.getElementById('searchRestaurant').value.toLowerCase().trim();
    const noteFilter = document.getElementById('noteFilter').value;
    const regionFilter = document.getElementById('regionFilter').value;
    const maxResults = document.getElementById('maxResults').value;

    // Filtrer par tous les critères
    filteredRestaurants = allRestaurants.filter(restaurant => {
        // Filtre par nom (recherche insensible à la casse)
        if (searchTerm && !restaurant.name.toLowerCase().includes(searchTerm)) {
            return false;
        }

        // Filtre par note
        if (noteFilter !== 'all' && restaurant.note !== noteFilter) {
            return false;
        }

        // Filtre par région
        if (regionFilter !== 'all' && restaurant.region !== regionFilter) {
            return false;
        }

        return true;
    });

    // Appliquer la limite de résultats de manière intelligente
    if (maxResults !== 'all' && !searchTerm) {
        const max = parseInt(maxResults);
        if (filteredRestaurants.length > max) {
            // Prioriser les restaurants dans la zone visible
            filteredRestaurants = prioritizeVisibleRestaurants(filteredRestaurants, max);
        }
    }

    displayRestaurants(filteredRestaurants);
    updateFilteredStats();
}

// Prioriser les restaurants dans la zone visible de la carte
function prioritizeVisibleRestaurants(restaurants, maxCount) {
    const bounds = map.getBounds();
    const visibleRestaurants = [];
    const outsideRestaurants = [];

    // Séparer les restaurants visibles de ceux hors zone
    restaurants.forEach(restaurant => {
        if (bounds.contains([restaurant.lat, restaurant.lng])) {
            visibleRestaurants.push(restaurant);
        } else {
            outsideRestaurants.push(restaurant);
        }
    });

    // Si on a assez de restaurants visibles, les prendre tous
    if (visibleRestaurants.length <= maxCount) {
        const remaining = maxCount - visibleRestaurants.length;
        // Ajouter des restaurants hors zone si on a de la place
        if (remaining > 0 && outsideRestaurants.length > 0) {
            const additionalRestaurants = getRandomSample(outsideRestaurants, remaining);
            return [...visibleRestaurants, ...additionalRestaurants];
        }
        return visibleRestaurants;
    }

    // Si on a trop de restaurants visibles, prendre un échantillon aléatoire
    return getRandomSample(visibleRestaurants, maxCount);
}

// Obtenir un échantillon aléatoire
function getRandomSample(array, size) {
    const shuffled = array.slice().sort(() => 0.5 - Math.random());
    return shuffled.slice(0, size);
}

// Fonction debounce pour optimiser la recherche en temps réel
function debounce(func, wait) {
    let timeout;
    return function executedFunction(...args) {
        const later = () => {
            clearTimeout(timeout);
            func(...args);
        };
        clearTimeout(timeout);
        timeout = setTimeout(later, wait);
    };
}

// Optimisations pour mobile
function optimizeForMobile() {
    // Détecter si on est sur mobile
    const isMobile = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent);

    if (isMobile) {
        // Ajuster la taille des marqueurs pour mobile
        const originalDisplayRestaurants = displayRestaurants;
        displayRestaurants = function(restaurants) {
            // Supprimer tous les marqueurs existants
            markerClusterGroup.clearLayers();

            if (restaurants.length === 0) {
                updateLoadingStatus('Aucun restaurant trouvé');
                return;
            }

            updateLoadingStatus(`Affichage de ${restaurants.length} restaurants...`);

            // Créer les marqueurs par batch pour éviter de bloquer l'interface
            const batchSize = 500; // Réduire la taille des batches sur mobile
            let currentIndex = 0;

            function processBatch() {
                const endIndex = Math.min(currentIndex + batchSize, restaurants.length);
                const batch = restaurants.slice(currentIndex, endIndex);

                batch.forEach(restaurant => {
                    const marker = L.circleMarker([restaurant.lat, restaurant.lng], {
                        radius: 6, // Légèrement plus grand sur mobile
                        fillColor: noteColors[restaurant.note] || '#666',
                        color: '#fff',
                        weight: 2,
                        opacity: 1,
                        fillOpacity: 0.8
                    });

                    // Créer le contenu du popup
                    const popupContent = createPopupContent(restaurant);
                    marker.bindPopup(popupContent, {
                        // Optimisations popup mobile
                        maxWidth: 280,
                        className: 'mobile-popup'
                    });

                    // Ajouter au cluster
                    markerClusterGroup.addLayer(marker);
                });

                currentIndex = endIndex;

                if (currentIndex < restaurants.length) {
                    // Traiter le prochain batch après un court délai
                    setTimeout(processBatch, 20);
                } else {
                    updateLoadingStatus('');
                }
            }

            processBatch();
        };

        // Ajuster la configuration du clustering pour mobile
        markerClusterGroup.options.maxClusterRadius = 60;
        markerClusterGroup.options.disableClusteringAtZoom = 14;

        // Ajouter des styles pour les popups mobiles
        const style = document.createElement('style');
        style.textContent = `
            .mobile-popup .leaflet-popup-content {
                font-size: 14px;
                line-height: 1.4;
            }
            .mobile-popup .popup-title {
                font-size: 16px;
                margin-bottom: 8px;
            }
            .mobile-popup .popup-info {
                margin-bottom: 6px;
            }
            .mobile-popup .popup-label {
                width: 70px;
                font-size: 12px;
            }
            .mobile-popup .popup-value {
                font-size: 13px;
            }
        `;
        document.head.appendChild(style);
    }
}

// Afficher les restaurants sur la carte avec clustering
function displayRestaurants(restaurants) {
    // Supprimer tous les marqueurs existants
    markerClusterGroup.clearLayers();

    if (restaurants.length === 0) {
        updateLoadingStatus('Aucun restaurant trouvé');
        return;
    }

    updateLoadingStatus(`Affichage de ${restaurants.length} restaurants...`);

    // Créer les marqueurs par batch pour éviter de bloquer l'interface
    const batchSize = 1000;
    let currentIndex = 0;

    function processBatch() {
        const endIndex = Math.min(currentIndex + batchSize, restaurants.length);
        const batch = restaurants.slice(currentIndex, endIndex);

        batch.forEach(restaurant => {
            const marker = L.circleMarker([restaurant.lat, restaurant.lng], {
                radius: 5,
                fillColor: noteColors[restaurant.note] || '#666',
                color: '#fff',
                weight: 1,
                opacity: 1,
                fillOpacity: 0.8
            });

            // Créer le contenu du popup
            const popupContent = createPopupContent(restaurant);
            marker.bindPopup(popupContent);

            // Ajouter au cluster
            markerClusterGroup.addLayer(marker);
        });

        currentIndex = endIndex;

        if (currentIndex < restaurants.length) {
            // Traiter le prochain batch après un court délai
            setTimeout(processBatch, 10);
        } else {
            updateLoadingStatus('');
        }
    }

    processBatch();
}

// Créer le contenu du popup
function createPopupContent(restaurant) {
    const noteClass = noteClasses[restaurant.note] || 'note-satisfaisant';

    return `
        <div class="popup-content">
            <div class="popup-title">${restaurant.name}</div>
            <div class="popup-info">
                <span class="popup-label">Adresse:</span>
                <span class="popup-value">${restaurant.address}</span>
            </div>
            <div class="popup-info">
                <span class="popup-label">Ville:</span>
                <span class="popup-value">${restaurant.postalCode} ${restaurant.city}</span>
            </div>
            <div class="popup-info">
                <span class="popup-label">Région:</span>
                <span class="popup-value">${restaurant.region}</span>
            </div>
            <div class="popup-info">
                <span class="popup-label">Activité:</span>
                <span class="popup-value">${restaurant.activity}</span>
            </div>
            <div class="popup-info">
                <span class="popup-label">Date:</span>
                <span class="popup-value">${restaurant.date}</span>
            </div>
            <div class="popup-info">
                <span class="popup-label">Note:</span>
                <span class="popup-value popup-note ${noteClass}">${restaurant.note}</span>
            </div>
        </div>
    `;
}

// Mettre à jour les statistiques globales
function updateStats() {
    const totalElement = document.getElementById('totalRestaurants');
    totalElement.textContent = `${allRestaurants.length.toLocaleString()} restaurants`;

    // Compter par note
    const noteCounts = {};
    allRestaurants.forEach(restaurant => {
        noteCounts[restaurant.note] = (noteCounts[restaurant.note] || 0) + 1;
    });

    const noteStats = Object.entries(noteCounts)
        .map(([note, count]) => `${note}: ${count.toLocaleString()}`)
        .join(' | ');

    document.getElementById('filteredRestaurants').textContent = noteStats;
}

// Mettre à jour les statistiques filtrées
function updateFilteredStats() {
    const filteredElement = document.getElementById('filteredRestaurants');
    const searchTerm = document.getElementById('searchRestaurant').value.trim();
    const noteFilter = document.getElementById('noteFilter').value;
    const regionFilter = document.getElementById('regionFilter').value;
    const maxResults = document.getElementById('maxResults').value;

    let statusText = `${filteredRestaurants.length.toLocaleString()} restaurants affichés`;

    // Ajouter des indicateurs de filtrage
    const filters = [];
    if (searchTerm) filters.push(`recherche: "${searchTerm}"`);
    if (noteFilter !== 'all') filters.push(`note: ${noteFilter}`);
    if (regionFilter !== 'all') filters.push(`région: ${regionFilter}`);

    // Ajouter info sur la zone visible si limite active
    if (maxResults !== 'all' && !searchTerm) {
        const bounds = map.getBounds();
        const visibleInBounds = filteredRestaurants.filter(restaurant =>
            bounds.contains([restaurant.lat, restaurant.lng])
        ).length;

        if (visibleInBounds < filteredRestaurants.length) {
            filters.push(`zone visible: ${visibleInBounds}`);
        }
    }

    if (filters.length > 0) {
        statusText += ` (${filters.join(', ')})`;
    }

    filteredElement.textContent = statusText;
}

// Mettre à jour le statut de chargement
function updateLoadingStatus(message) {
    const statusElement = document.getElementById('loadingStatus');
    if (message) {
        statusElement.textContent = message;
        statusElement.className = 'loading-indicator';
    } else {
        statusElement.textContent = '';
        statusElement.className = '';
    }
}

// Initialisation de l'application
document.addEventListener('DOMContentLoaded', function() {
    initMap();
    loadCSVData();

    // Ajouter les événements de filtrage
    document.getElementById('searchRestaurant').addEventListener('input', debounce(applyFilters, 300));
    document.getElementById('noteFilter').addEventListener('change', applyFilters);
    document.getElementById('regionFilter').addEventListener('change', applyFilters);
    document.getElementById('maxResults').addEventListener('change', applyFilters);

    // Recalculer les filtres quand la vue de la carte change
    map.on('moveend', debounce(applyFilters, 500));
    map.on('zoomend', debounce(applyFilters, 500));

    // Optimisations mobiles
    optimizeForMobile();
});
