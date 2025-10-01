const express = require('express');
const http = require('http');
const socketIo = require('socket.io');
const cors = require('cors');
const { v4: uuidv4 } = require('uuid');
const path = require('path');
const fs = require('fs');

const app = express();
const server = http.createServer(app);
const io = socketIo(server, {
    cors: {
        origin: "*",
        methods: ["GET", "POST"]
    }
});

// Middleware
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname)));

const PORT = process.env.PORT || 3001;

// Player colors for automatic assignment
const PLAYER_COLORS = [
    '#ef4444', // Red
    '#3b82f6', // Blue  
    '#22c55e', // Green
    '#f59e0b', // Amber
    '#8b5cf6', // Violet
    '#ec4899', // Pink
    '#06b6d4', // Cyan
    '#84cc16', // Lime
    '#f97316', // Orange
    '#6366f1'  // Indigo
];

// Game State (stored in RAM)
let gameState = {
    players: new Map(), // playerId -> player object
    provinces: new Map(), // provinceName -> ownerId
    gameHistory: [],
    nextColorIndex: 0
};

// Game Settings
let gameSettings = {
    neutralAttackRate: 90, // Tarafsız ile saldırı kazanma oranı (%)
    enemyAttackRate: 70    // Düşman ile saldırı kazanma oranı (%)
};

// Load Turkey provinces data
let turkeyProvinces = [];
try {
    const data = fs.readFileSync(path.join(__dirname, 'tr-cities.json'), 'utf8');
    const geoData = JSON.parse(data);
    turkeyProvinces = geoData.features.map(feature => feature.properties.name);
    console.log(`${turkeyProvinces.length} il yüklendi`);
} catch (error) {
    console.error('Türkiye illeri verilerini yükleme hatası:', error);
    // Fallback with major cities
    turkeyProvinces = [
        'İstanbul', 'Ankara', 'İzmir', 'Bursa', 'Antalya', 'Adana', 'Konya', 'Şanlıurfa',
        'Gaziantep', 'Kayseri', 'Mersin', 'Eskişehir', 'Diyarbakır', 'Samsun', 'Denizli'
    ];
}

// Initialize provinces as neutral
turkeyProvinces.forEach(province => {
    gameState.provinces.set(province, null); // null = neutral/unowned
});

// Helper Functions
function getPlayerColor() {
    const color = PLAYER_COLORS[gameState.nextColorIndex % PLAYER_COLORS.length];
    gameState.nextColorIndex++;
    return color;
}

function calculateBattleResult(attackerId, defenderId) {
    // Oyun ayarlarından kazanma oranlarını al
    let attackerWinProbability;

    if (defenderId === null) {
        // Tarafsız ile saldırı: ayarlardan oran al
        attackerWinProbability = gameSettings.neutralAttackRate / 100;
    } else {
        // Başka oyuncuya saldırı: ayarlardan oran al
        attackerWinProbability = gameSettings.enemyAttackRate / 100;
    }

    const random = Math.random();
    return random < attackerWinProbability ? attackerId : defenderId;
}

function getLeaderboard() {
    const leaderboard = Array.from(gameState.players.values())
        .map(player => ({
            id: player.id,
            name: player.name,
            color: player.color,
            provinces: player.provinces.length,
            joinedAt: player.joinedAt
        }))
        .sort((a, b) => b.provinces - a.provinces);

    return leaderboard;
}

function getGameStateForClient() {
    return {
        players: Array.from(gameState.players.values()).map(player => ({
            id: player.id,
            name: player.name,
            color: player.color,
            provinces: player.provinces.length
        })),
        provinces: Object.fromEntries(gameState.provinces),
        gameHistory: gameState.gameHistory.slice(-50), // Last 50 events
        leaderboard: getLeaderboard()
    };
}

function addGameEvent(type, data) {
    const event = {
        id: uuidv4(),
        type: type,
        timestamp: new Date().toISOString(),
        ...data
    };

    gameState.gameHistory.push(event);

    // Keep only last 100 events
    if (gameState.gameHistory.length > 100) {
        gameState.gameHistory = gameState.gameHistory.slice(-100);
    }

    return event;
}

function updatePlayerProvinces(playerId) {
    const player = gameState.players.get(playerId);
    if (!player) return;

    player.provinces = [];
    for (let [province, owner] of gameState.provinces) {
        if (owner === playerId) {
            player.provinces.push(province);
        }
    }
}

// Türkiye illeri komşuluk haritası - Kapsamlı ve doğru sürüm (resmi veriler)
const PROVINCE_ADJACENCY = {
    "Adana": ["Mersin", "Osmaniye", "Hatay", "Kahramanmaraş", "Kayseri", "Niğde"],
    "Adıyaman": ["Malatya", "Kahramanmaraş", "Gaziantep", "Şanlıurfa", "Diyarbakır"],
    "Afyonkarahisar": ["Kütahya", "Uşak", "Denizli", "Burdur", "Isparta", "Konya", "Eskişehir"],
    "Ağrı": ["Kars", "Iğdır", "Erzurum", "Muş", "Bitlis", "Van"],
    "Aksaray": ["Ankara", "Kırşehir", "Nevşehir", "Niğde", "Konya"],
    "Amasya": ["Tokat", "Yozgat", "Çorum", "Samsun"],
    "Ankara": ["Kırıkkale", "Kırşehir", "Aksaray", "Konya", "Eskişehir", "Bolu", "Çankırı"],
    "Antalya": ["Muğla", "Burdur", "Isparta", "Konya", "Karaman", "Mersin"],
    "Ardahan": ["Artvin", "Erzurum", "Kars"],
    "Artvin": ["Rize", "Erzurum", "Ardahan"],
    "Aydın": ["İzmir", "Manisa", "Denizli", "Muğla"],
    "Balıkesir": ["Çanakkale", "Bursa", "Kütahya", "Manisa", "İzmir"],
    "Bartın": ["Kastamonu", "Karabük", "Zonguldak"],
    "Batman": ["Siirt", "Bitlis", "Muş", "Diyarbakır", "Mardin"],
    "Bayburt": ["Gümüşhane", "Erzurum", "Erzincan", "Trabzon", "Rize"],
    "Bilecik": ["Kütahya", "Bursa", "Sakarya", "Bolu", "Eskişehir"],
    "Bingöl": ["Erzurum", "Muş", "Diyarbakır", "Elazığ", "Tunceli"],
    "Bitlis": ["Ağrı", "Muş", "Van", "Siirt", "Batman"],
    "Bolu": ["Zonguldak", "Düzce", "Sakarya", "Bilecik", "Eskişehir", "Ankara", "Çankırı", "Karabük"],
    "Burdur": ["Denizli", "Afyonkarahisar", "Isparta", "Antalya"],
    "Bursa": ["Balıkesir", "Kütahya", "Bilecik", "Sakarya", "Yalova"],
    "Çanakkale": ["Balıkesir", "Tekirdağ", "Edirne"],
    "Çankırı": ["Bolu", "Karabük", "Kastamonu", "Çorum", "Kırıkkale", "Ankara"],
    "Çorum": ["Amasya", "Yozgat", "Kırıkkale", "Ankara", "Çankırı", "Kastamonu", "Samsun"],
    "Denizli": ["Aydın", "Muğla", "Burdur", "Isparta", "Afyonkarahisar", "Uşak", "Manisa"],
    "Diyarbakır": ["Batman", "Mardin", "Şanlıurfa", "Adıyaman", "Malatya", "Elazığ", "Bingöl", "Muş"],
    "Düzce": ["Sakarya", "Bolu", "Zonguldak"],
    "Edirne": ["Tekirdağ", "Kırklareli", "Çanakkale"],
    "Elazığ": ["Bingöl", "Muş", "Diyarbakır", "Malatya", "Tunceli"],
    "Erzincan": ["Erzurum", "Bayburt", "Gümüşhane", "Giresun", "Sivas", "Tunceli", "Bingöl"],
    "Erzurum": ["Kars", "Ağrı", "Muş", "Bingöl", "Erzincan", "Bayburt", "Rize", "Artvin", "Ardahan"],
    "Eskişehir": ["Bilecik", "Kütahya", "Afyonkarahisar", "Konya", "Ankara"],
    "Gaziantep": ["Kilis", "Hatay", "Osmaniye", "Kahramanmaraş", "Adıyaman", "Şanlıurfa"],
    "Giresun": ["Ordu", "Sivas", "Erzincan", "Gümüşhane", "Trabzon"],
    "Gümüşhane": ["Trabzon", "Bayburt", "Erzincan", "Giresun"],
    "Hakkari": ["Van", "Şırnak"],
    "Hatay": ["Adana", "Osmaniye", "Gaziantep", "Kilis"],
    "Iğdır": ["Ağrı", "Kars", "Ardahan"],
    "Isparta": ["Afyonkarahisar", "Konya", "Antalya", "Burdur"],
    "İstanbul": ["Kocaeli", "Tekirdağ"],
    "İzmir": ["Manisa", "Aydın", "Balıkesir"],
    "Kahramanmaraş": ["Adana", "Osmaniye", "Gaziantep", "Adıyaman", "Malatya", "Sivas", "Kayseri"],
    "Karabük": ["Bartın", "Kastamonu", "Çankırı", "Bolu", "Zonguldak"],
    "Karaman": ["Konya", "Mersin", "Antalya"],
    "Kars": ["Ardahan", "Erzurum", "Ağrı", "Iğdır"],
    "Kastamonu": ["Bartın", "Karabük", "Çankırı", "Çorum", "Sinop"],
    "Kayseri": ["Nevşehir", "Niğde", "Adana", "Kahramanmaraş", "Sivas", "Yozgat"],
    "Kilis": ["Gaziantep", "Hatay"],
    "Kırıkkale": ["Ankara", "Çankırı", "Çorum", "Yozgat", "Kırşehir"],
    "Kırklareli": ["Edirne", "Tekirdağ"],
    "Kırşehir": ["Aksaray", "Nevşehir", "Kayseri", "Yozgat", "Kırıkkale", "Ankara"],
    "Kocaeli": ["İstanbul", "Sakarya", "Yalova"],
    "Konya": ["Ankara", "Aksaray", "Niğde", "Karaman", "Antalya", "Isparta", "Afyonkarahisar", "Eskişehir"],
    "Kütahya": ["Bursa", "Balıkesir", "Manisa", "Uşak", "Afyonkarahisar", "Eskişehir", "Bilecik"],
    "Malatya": ["Erzincan", "Bingöl", "Elazığ", "Adıyaman", "Kahramanmaraş", "Sivas"],
    "Manisa": ["İzmir", "Aydın", "Denizli", "Uşak", "Kütahya", "Balıkesir"],
    "Mardin": ["Şırnak", "Batman", "Diyarbakır", "Şanlıurfa"],
    "Mersin": ["Adana", "Karaman", "Antalya"],
    "Muğla": ["Antalya", "Burdur", "Denizli", "Aydın"],
    "Muş": ["Ağrı", "Erzurum", "Bingöl", "Diyarbakır", "Batman", "Bitlis", "Van"],
    "Nevşehir": ["Aksaray", "Kırşehir", "Yozgat", "Kayseri", "Niğde"],
    "Niğde": ["Aksaray", "Nevşehir", "Kayseri", "Adana", "Konya"],
    "Ordu": ["Giresun", "Sivas", "Tokat", "Samsun"],
    "Osmaniye": ["Hatay", "Gaziantep", "Kahramanmaraş", "Adana"],
    "Rize": ["Trabzon", "Bayburt", "Erzurum", "Artvin"],
    "Sakarya": ["Bolu", "Bilecik", "Bursa", "Kocaeli", "Düzce"],
    "Samsun": ["Sinop", "Çorum", "Amasya", "Tokat", "Ordu"],
    "Siirt": ["Batman", "Bitlis", "Van", "Şırnak"],
    "Sinop": ["Kastamonu", "Çorum", "Samsun"],
    "Sivas": ["Kayseri", "Yozgat", "Çorum", "Amasya", "Tokat", "Ordu", "Giresun", "Erzincan", "Malatya", "Kahramanmaraş"],
    "Şanlıurfa": ["Gaziantep", "Adıyaman", "Diyarbakır", "Mardin"],
    "Şırnak": ["Hakkari", "Siirt", "Mardin"],
    "Tekirdağ": ["İstanbul", "Kırklareli", "Edirne", "Çanakkale"],
    "Tokat": ["Amasya", "Samsun", "Ordu", "Sivas", "Yozgat"],
    "Trabzon": ["Rize", "Bayburt", "Gümüşhane", "Giresun"],
    "Tunceli": ["Erzincan", "Bingöl", "Elazığ"],
    "Uşak": ["Kütahya", "Afyonkarahisar", "Denizli", "Manisa"],
    "Van": ["Ağrı", "Bitlis", "Muş", "Siirt", "Hakkari"],
    "Yalova": ["İstanbul", "Kocaeli", "Bursa"],
    "Yozgat": ["Ankara", "Kırıkkale", "Kırşehir", "Nevşehir", "Kayseri", "Sivas", "Çorum", "Tokat"],
    "Zonguldak": ["Düzce", "Bolu", "Karabük", "Bartın"]
};

function getAdjacentProvinces(provinceName) {
    return PROVINCE_ADJACENCY[provinceName] || [];
}

// Oyuncunun saldırabileceği illeri kontrol et
function canAttackProvince(playerId, targetProvince) {
    const player = gameState.players.get(playerId);
    if (!player || player.provinces.length === 0) {
        return false;
    }

    // Oyuncunun herhangi bir iline komşu mu kontrol et
    for (const ownedProvince of player.provinces) {
        const adjacentProvinces = getAdjacentProvinces(ownedProvince);
        if (adjacentProvinces.includes(targetProvince)) {
            return true;
        }
    }

    return false;
}

// API Routes

// POST /join - Player joins the game
app.post('/join', (req, res) => {
    try {
        const { name } = req.body;

        if (!name || typeof name !== 'string' || name.trim().length === 0) {
            return res.status(400).json({ error: 'Geçerli bir oyuncu adı gerekli' });
        }

        // İsmin zaten alınıp alınmadığını kontrol et
        const existingPlayer = Array.from(gameState.players.values())
            .find(player => player.name.toLowerCase() === name.trim().toLowerCase());

        if (existingPlayer) {
            return res.status(400).json({ error: 'Oyuncu adı zaten alınmış' });
        }

        const playerId = uuidv4();
        const playerColor = getPlayerColor();

        const newPlayer = {
            id: playerId,
            name: name.trim(),
            color: playerColor,
            provinces: [],
            joinedAt: new Date().toISOString()
        };

        gameState.players.set(playerId, newPlayer);

        // Oyuncuya rastgele bir başlangıç ili ver
        const neutralProvinces = Array.from(gameState.provinces.entries())
            .filter(([province, owner]) => owner === null)
            .map(([province]) => province);

        if (neutralProvinces.length > 0) {
            const randomProvince = neutralProvinces[Math.floor(Math.random() * neutralProvinces.length)];
            gameState.provinces.set(randomProvince, playerId);
            newPlayer.provinces.push(randomProvince);

            // Oyun olayı ekle
            addGameEvent('join', {
                playerId: playerId,
                playerName: newPlayer.name,
                province: randomProvince,
                message: `${newPlayer.name} oyuna katıldı ve ${randomProvince}'i ele geçirdi`
            });
        } else {
            // İl olmadan katılma için oyun olayı ekle
            addGameEvent('join', {
                playerId: playerId,
                playerName: newPlayer.name,
                message: `${newPlayer.name} oyuna katıldı`
            });
        }

        // Broadcast to all clients
        io.emit('gameStateUpdate', getGameStateForClient());

        res.json({
            success: true,
            player: {
                id: playerId,
                name: newPlayer.name,
                color: playerColor,
                provinces: newPlayer.provinces.length
            }
        });

    } catch (error) {
        console.error('/join hatası:', error);
        res.status(500).json({ error: 'İç sunucu hatası' });
    }
});

// POST /attack - Player attacks another province
app.post('/attack', (req, res) => {
    try {
        const { playerId, targetProvince } = req.body;

        if (!playerId || !targetProvince) {
            return res.status(400).json({ error: 'Oyuncu ID\'si ve hedef il gerekli' });
        }

        const attacker = gameState.players.get(playerId);
        if (!attacker) {
            return res.status(404).json({ error: 'Oyuncu bulunamadı' });
        }

        if (!turkeyProvinces.includes(targetProvince)) {
            return res.status(400).json({ error: 'Geçersiz il adı' });
        }

        const currentOwner = gameState.provinces.get(targetProvince);

        // Kendi iline saldıramazsın
        if (currentOwner === playerId) {
            return res.status(400).json({ error: 'Kendi ilinize saldıramazsınız' });
        }

        // Saldıranın en az bir ili olup olmadığını kontrol et (saldırmak için en az bir ile sahip olmalı)
        if (attacker.provinces.length === 0) {
            return res.status(400).json({ error: 'Saldırmak için en az bir ile sahip olmalısınız' });
        }

        // Hedef ilin oyuncunun sahip olduğu herhangi bir ile komşu olup olmadığını kontrol et
        if (!canAttackProvince(playerId, targetProvince)) {
            return res.status(400).json({ error: 'Sadece sahip olduğunuz illere komşu illere saldırabilirsiniz' });
        }

        // Savaş sonucunu belirle
        const winner = calculateBattleResult(playerId, currentOwner);
        const attackerWon = winner === playerId;

        let battleResult;
        let gameEvent;

        if (attackerWon) {
            // Saldıran kazanır - ili al
            gameState.provinces.set(targetProvince, playerId);

            if (currentOwner) {
                const defender = gameState.players.get(currentOwner);
                battleResult = {
                    success: true,
                    winner: attacker.name,
                    loser: defender ? defender.name : 'Bilinmeyen',
                    province: targetProvince,
                    message: `${attacker.name}, ${targetProvince}'i ${defender ? defender.name : 'Bilinmeyen'}'den fethetti`
                };

                gameEvent = addGameEvent('attack', {
                    attackerId: playerId,
                    attackerName: attacker.name,
                    defenderId: currentOwner,
                    defenderName: defender ? defender.name : 'Bilinmeyen',
                    province: targetProvince,
                    winner: playerId,
                    message: `${targetProvince} Savaşı: ${attacker.name}, ${defender ? defender.name : 'Bilinmeyen'}'i yendi`
                });

                // Her iki oyuncunun il listelerini güncelle
                updatePlayerProvinces(playerId);
                updatePlayerProvinces(currentOwner);
            } else {
                // Tarafsız ili fethetti
                battleResult = {
                    success: true,
                    winner: attacker.name,
                    loser: 'Tarafsız',
                    province: targetProvince,
                    message: `${attacker.name} tarafsız ${targetProvince}'i fethetti`
                };

                gameEvent = addGameEvent('conquest', {
                    playerId: playerId,
                    playerName: attacker.name,
                    province: targetProvince,
                    message: `${attacker.name} ${targetProvince}'i fethetti`
                });

                updatePlayerProvinces(playerId);
            }
        } else {
            // Savunan kazanır - sahiplikte değişiklik yok
            const defender = currentOwner ? gameState.players.get(currentOwner) : null;

            battleResult = {
                success: false,
                winner: defender ? defender.name : 'Tarafsız',
                loser: attacker.name,
                province: targetProvince,
                message: `${attacker.name}'in ${targetProvince}'e saldırısı ${defender ? defender.name : 'yerel güçler'} tarafından püskürtüldü`
            };

            gameEvent = addGameEvent('defense', {
                attackerId: playerId,
                attackerName: attacker.name,
                defenderId: currentOwner,
                defenderName: defender ? defender.name : 'Tarafsız',
                province: targetProvince,
                winner: currentOwner,
                message: `${targetProvince} Savunması: ${defender ? defender.name : 'Yerel güçler'} ${attacker.name}'in saldırısını püskürtütü`
            });
        }

        // Broadcast to all clients
        io.emit('gameStateUpdate', getGameStateForClient());
        io.emit('battleResult', battleResult);

        res.json({
            success: true,
            battleResult: battleResult,
            gameState: getGameStateForClient()
        });

    } catch (error) {
        console.error('/attack hatası:', error);
        res.status(500).json({ error: 'İç sunucu hatası' });
    }
});

// GET /state - Get current game state
app.get('/state', (req, res) => {
    try {
        res.json({
            success: true,
            gameState: getGameStateForClient()
        });
    } catch (error) {
        console.error('/state hatası:', error);
        res.status(500).json({ error: 'İç sunucu hatası' });
    }
});

// GET /provinces - Get list of all provinces
app.get('/provinces', (req, res) => {
    try {
        res.json({
            success: true,
            provinces: turkeyProvinces
        });
    } catch (error) {
        console.error('/provinces hatası:', error);
        res.status(500).json({ error: 'İç sunucu hatası' });
    }
});

// POST /delete-player - Oyuncuyu sil
app.post('/delete-player', (req, res) => {
    try {
        const { playerId } = req.body;

        if (!playerId) {
            return res.status(400).json({ error: 'Oyuncu ID\'si gerekli' });
        }

        const player = gameState.players.get(playerId);
        if (!player) {
            return res.status(404).json({ error: 'Oyuncu bulunamadı' });
        }

        // Oyuncunun sahip olduğu tüm illeri tarafsız yap
        for (let [province, owner] of gameState.provinces) {
            if (owner === playerId) {
                gameState.provinces.set(province, null);
            }
        }

        // Oyuncuyu oyun durumundan kaldır
        gameState.players.delete(playerId);

        // Oyun olayı ekle
        addGameEvent('player_deleted', {
            playerId: playerId,
            playerName: player.name,
            message: `${player.name} oyundan silindi`
        });

        // Tüm istemcilere yayınla
        io.emit('gameStateUpdate', getGameStateForClient());

        res.json({
            success: true,
            message: 'Oyuncu başarıyla silindi'
        });

    } catch (error) {
        console.error('/delete-player hatası:', error);
        res.status(500).json({ error: 'İç sunucu hatası' });
    }
});

// POST /update-player-name - Oyuncu ismini güncelle
app.post('/update-player-name', (req, res) => {
    try {
        const { playerId, newName } = req.body;

        if (!playerId || !newName) {
            return res.status(400).json({ error: 'Oyuncu ID\'si ve yeni isim gerekli' });
        }

        if (typeof newName !== 'string' || newName.trim().length === 0) {
            return res.status(400).json({ error: 'Geçerli bir isim gerekli' });
        }

        const player = gameState.players.get(playerId);
        if (!player) {
            return res.status(404).json({ error: 'Oyuncu bulunamadı' });
        }

        const trimmedName = newName.trim();

        // İsmin zaten başka bir oyuncu tarafından kullanılıp kullanılmadığını kontrol et
        const existingPlayer = Array.from(gameState.players.values())
            .find(p => p.id !== playerId && p.name.toLowerCase() === trimmedName.toLowerCase());

        if (existingPlayer) {
            return res.status(400).json({ error: 'Bu isim zaten başka bir oyuncu tarafından kullanılıyor' });
        }

        const oldName = player.name;
        player.name = trimmedName;

        // Oyun olayı ekle
        addGameEvent('player_name_changed', {
            playerId: playerId,
            oldName: oldName,
            newName: trimmedName,
            message: `${oldName} ismini ${trimmedName} olarak değiştirdi`
        });

        // Tüm istemcilere yayınla
        io.emit('gameStateUpdate', getGameStateForClient());

        res.json({
            success: true,
            message: 'Oyuncu ismi başarıyla güncellendi',
            player: {
                id: playerId,
                name: trimmedName,
                color: player.color,
                provinces: player.provinces.length
            }
        });

    } catch (error) {
        console.error('/update-player-name hatası:', error);
        res.status(500).json({ error: 'İç sunucu hatası' });
    }
});

// POST /update-game-settings - Oyun ayarlarını güncelle
app.post('/update-game-settings', (req, res) => {
    try {
        const { neutralAttackRate, enemyAttackRate } = req.body;

        // Giriş kontrollü
        if (neutralAttackRate !== undefined) {
            if (typeof neutralAttackRate !== 'number' || neutralAttackRate < 1 || neutralAttackRate > 100) {
                return res.status(400).json({ error: 'Tarafsız saldırı oranı 1-100 arasında olmalı' });
            }
            gameSettings.neutralAttackRate = neutralAttackRate;
        }

        if (enemyAttackRate !== undefined) {
            if (typeof enemyAttackRate !== 'number' || enemyAttackRate < 1 || enemyAttackRate > 100) {
                return res.status(400).json({ error: 'Düşman saldırı oranı 1-100 arasında olmalı' });
            }
            gameSettings.enemyAttackRate = enemyAttackRate;
        }

        // Oyun olayı ekle
        addGameEvent('settings_changed', {
            neutralAttackRate: gameSettings.neutralAttackRate,
            enemyAttackRate: gameSettings.enemyAttackRate,
            message: `Oyun ayarları güncellendi: Tarafsız %${gameSettings.neutralAttackRate}, Düşman %${gameSettings.enemyAttackRate}`
        });

        // Tüm istemcilere yayınla
        io.emit('gameStateUpdate', getGameStateForClient());

        res.json({
            success: true,
            message: 'Oyun ayarları başarıyla güncellendi',
            settings: gameSettings
        });

    } catch (error) {
        console.error('/update-game-settings hatası:', error);
        res.status(500).json({ error: 'İç sunucu hatası' });
    }
});

// POST /reset - Reset game (for development/testing)
app.post('/reset', (req, res) => {
    try {
        // Oyun durumunu sıfırla
        gameState.players.clear();
        gameState.gameHistory = [];
        gameState.nextColorIndex = 0;

        // Tüm illeri tarafsıza çevir
        turkeyProvinces.forEach(province => {
            gameState.provinces.set(province, null);
        });

        addGameEvent('reset', {
            message: 'Oyun sıfırlandı'
        });

        // Tüm istemcilere yayınla
        io.emit('gameStateUpdate', getGameStateForClient());

        res.json({
            success: true,
            message: 'Oyun başarıyla sıfırlandı'
        });

    } catch (error) {
        console.error('/reset hatası:', error);
        res.status(500).json({ error: 'İç sunucu hatası' });
    }
});

// Serve static files
app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'index.html'));
});

// Socket.IO connection handling
io.on('connection', (socket) => {
    console.log('Yeni istemci bağlandı:', socket.id);

    // Yeni istemciye mevcut oyun durumunu gönder
    socket.emit('gameStateUpdate', getGameStateForClient());

    socket.on('disconnect', () => {
        console.log('İstemci bağlantısı kesildi:', socket.id);
    });

    // Oyuncu eylemlerini socket üzerinden işle
    socket.on('joinGame', (data) => {
        console.log('Oyuncu socket üzerinden katılıyor:', data);
        // Katılmayı socket üzerinden de işleyebilirsiniz
    });

    socket.on('requestGameState', () => {
        socket.emit('gameStateUpdate', getGameStateForClient());
    });
});

// Error handling middleware
app.use((err, req, res, next) => {
    console.error('İşlenmeyen hata:', err);
    res.status(500).json({ error: 'İç sunucu hatası' });
});

// Sunucuyu başlat
server.listen(PORT, () => {
    console.log(`🚀 Türkiye Fetih Oyunu Sunucusu ${PORT} portunda çalışıyor`);
    console.log(`📍 Oyun şu adreste mevcut: http://localhost:${PORT}`);
    console.log(`🗺️  ${turkeyProvinces.length} il yüklendi`);
    console.log(`🎮 Oyun durumu ${gameState.players.size} oyuncu ile başlatıldı`);
});

module.exports = { app, server, io };