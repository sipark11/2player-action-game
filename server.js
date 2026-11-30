const express = require('express');
const http = require('http');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static('public'));

const MAP_WIDTH = 900;
const MAP_HEIGHT = 500;
const GROUND_Y = 440;
const GRAVITY = 0.16;
const JUMP_FORCE = -6.0;
const FAST_FALL_SPEED = 9.5;
const HALF = 18;
const WIN_SCORE = 2; // 3판 2선승제
const BASE_HP = 120;

const MAPS = [
  {
    id: 0,
    name: '네온 아레나',
    desc: '균형 잡힌 발판과 엄폐물',
    bg: '#131126',
    platforms: [
      { x: 110, y: 340, w: 180, h: 16 },
      { x: 610, y: 340, w: 180, h: 16 },
      { x: 350, y: 240, w: 200, h: 16 }
    ],
    blocks: [
      { x: 250, y: 380, w: 50, h: 60 },
      { x: 600, y: 380, w: 50, h: 60 },
      { x: 425, y: 350, w: 50, h: 90 }
    ]
  },
  {
    id: 1,
    name: '스카이 타워',
    desc: '다층 공중 발판 중심의 수직 전장',
    bg: '#0c162b',
    platforms: [
      { x: 80, y: 350, w: 160, h: 16 },
      { x: 660, y: 350, w: 160, h: 16 },
      { x: 260, y: 265, w: 140, h: 16 },
      { x: 500, y: 265, w: 140, h: 16 },
      { x: 370, y: 175, w: 160, h: 16 }
    ],
    blocks: [
      { x: 425, y: 380, w: 50, h: 60 }
    ]
  },
  {
    id: 2,
    name: '철벽 요새',
    desc: '높은 엄폐물과 저격 지대가 있는 요새',
    bg: '#1c121f',
    platforms: [
      { x: 40, y: 280, w: 150, h: 16 },
      { x: 710, y: 280, w: 150, h: 16 },
      { x: 360, y: 310, w: 180, h: 16 }
    ],
    blocks: [
      { x: 190, y: 340, w: 50, h: 100 },
      { x: 660, y: 340, w: 50, h: 100 },
      { x: 320, y: 390, w: 45, h: 50 },
      { x: 535, y: 390, w: 45, h: 50 }
    ]
  }
];

const MODE_CONFIG = {
  '1v1': { maxPlayers: 2, label: '1:1' },
  '1v1v1': { maxPlayers: 3, label: '1:1:1' },
  '2v2': { maxPlayers: 4, label: '2:2' }
};

const rooms = {};

function getRoomList() {
  return Object.values(rooms).map(r => ({
    id: r.id,
    name: r.name,
    mode: r.mode,
    modeLabel: MODE_CONFIG[r.mode].label,
    hasPassword: !!r.password,
    playerCount: Object.keys(r.players).length,
    maxPlayers: MODE_CONFIG[r.mode].maxPlayers,
    state: r.state
  }));
}

function broadcastRoomList() {
  io.emit('roomList', getRoomList());
}

function getSpawnX(mode, slot) {
  if (mode === '1v1') {
    return slot === 1 ? 90 : 810;
  }
  if (mode === '1v1v1') {
    if (slot === 1) return 90;
    if (slot === 2) return 450; // 중앙 상단/하단 안전 위치
    return 810;
  }
  // 2v2: 팀 1 (슬롯 1, 2) 왼쪽, 팀 2 (슬롯 3, 4) 오른쪽
  if (slot === 1) return 90;
  if (slot === 2) return 150;
  if (slot === 3) return 750;
  return 810;
}

function getTeamBySlot(mode, slot) {
  if (mode === '2v2') {
    return (slot === 1 || slot === 2) ? 1 : 2;
  }
  return slot; // 1:1 및 1:1:1은 각자 개인 팀
}

function createPlayer(socketId, mode, slot, profile) {
  const team = getTeamBySlot(mode, slot);
  const defaultColor = team === 1 ? '#00f5d4' : (team === 2 ? '#ff2a85' : '#fee440');
  return {
    id: socketId,
    slot,
    team,
    nickname: (profile?.nickname || '').trim().slice(0, 10) || `PLAYER ${slot}`,
    color: profile?.color || defaultColor,
    x: getSpawnX(mode, slot),
    y: (mode === '1v1v1' && slot === 2) ? 160 : (GROUND_Y - HALF),
    vx: 0,
    vy: 0,
    onGround: false,
    hp: BASE_HP,
    maxHp: BASE_HP,
    shieldHp: 0,
    score: 0,
    weapon: 1,
    ammo: 6,
    maxAmmo: 6,
    reloading: false,
    reloadEndTime: 0,
    power: null,
    angle: team === 1 ? 0 : Math.PI,
    lastKnifeTime: 0,
    lastPistolTime: 0,
    lastPowerTime: -30000,
    stealthEndTime: 0,
    bindState: null,      // null | 'struggle' | 'locked'
    bindEndTime: 0,
    bindStartTime: 0,
    bindSpaceCount: 0,
    dead: false,
    inputs: { left: false, right: false, jump: false, down: false }
  };
}

function resetPlayerForSet(room, p) {
  p.x = getSpawnX(room.mode, p.slot);
  p.y = (room.mode === '1v1v1' && p.slot === 2) ? 160 : (GROUND_Y - HALF);
  p.vx = 0;
  p.vy = 0;
  p.onGround = false;
  p.hp = p.maxHp;
  p.shieldHp = 0;
  p.weapon = 1;
  p.ammo = p.maxAmmo;
  p.reloading = false;
  p.reloadEndTime = 0;
  p.lastKnifeTime = 0;
  p.lastPistolTime = 0;
  p.lastPowerTime = -30000;
  p.stealthEndTime = 0;
  p.bindState = null;
  p.bindEndTime = 0;
  p.bindSpaceCount = 0;
  p.dead = false;
  p.angle = p.team === 1 ? 0 : Math.PI;
  p.inputs = { left: false, right: false, jump: false, down: false };
}

function collidesWithBlocks(cx, cy, half, blocks) {
  for (const b of blocks) {
    if (cx + half > b.x && cx - half < b.x + b.w && cy + half > b.y && cy - half < b.y + b.h) {
      return b;
    }
  }
  return null;
}

function isEnemy(room, p1, p2) {
  if (!p1 || !p2 || p1.id === p2.id) return false;
  if (room.mode === '2v2') return p1.team !== p2.team;
  return true;
}

function checkSetEnd(room, now) {
  if (room.state !== 'playing') return;
  const alivePlayers = Object.values(room.players).filter(p => !p.dead);

  if (room.mode === '2v2') {
    const aliveTeams = [...new Set(alivePlayers.map(p => p.team))];
    if (aliveTeams.length <= 1) {
      const winTeam = aliveTeams[0] || 1;
      room.teamScores[winTeam] = (room.teamScores[winTeam] || 0) + 1;
      Object.values(room.players).forEach(p => {
        if (p.team === winTeam) p.score = room.teamScores[winTeam];
      });
      triggerRoundFinish(room, winTeam === 1 ? 'RED TEAM 세트 승리!' : 'BLUE TEAM 세트 승리!', room.teamScores[winTeam] >= WIN_SCORE, winTeam === 1 ? 'RED TEAM' : 'BLUE TEAM', now);
    }
  } else {
    // 1:1 또는 1:1:1
    if (alivePlayers.length <= 1) {
      const survivor = alivePlayers[0];
      if (survivor) {
        survivor.score += 1;
        triggerRoundFinish(room, `${survivor.nickname} 세트 승리!`, survivor.score >= WIN_SCORE, survivor.nickname, now);
      } else {
        triggerRoundFinish(room, '무승부! 재경기', false, '', now);
      }
    }
  }
}

function triggerRoundFinish(room, bannerText, isMatchOver, finalWinnerName, now) {
  room.state = 'round_end';
  room.roundEndUntil = now + 2000; // 2초 동안 마지막 공격 장면 정지 연출
  room.roundBanner = bannerText;
  room.pendingMatchOver = isMatchOver;
  room.winnerName = finalWinnerName;
}

function damagePlayer(room, target, attacker, amount, now, impactX, impactY) {
  if (target.dead || room.state !== 'playing') return;

  // 타격 이펙트 생성 (마지막 공격도 2초 동안 선명히 보이도록)
  room.effects.push({
    type: 'hit_spark',
    x: impactX ?? target.x,
    y: impactY ?? target.y,
    createdAt: now,
    duration: 500
  });

  if (target.shieldHp > 0) {
    const absorbed = Math.min(target.shieldHp, amount);
    target.shieldHp -= absorbed;
    amount -= absorbed;
  }

  if (amount > 0) {
    target.hp -= amount;
  }

  if (target.hp <= 0) {
    target.hp = 0;
    target.dead = true;
    room.effects.push({
      type: 'ko_burst',
      x: target.x,
      y: target.y,
      color: target.color,
      createdAt: now,
      duration: 2000
    });
    checkSetEnd(room, now);
  }
}

function startCountdown(room, nextState, seconds, onComplete) {
  room.countdown = seconds;
  io.to(room.id).emit('phaseUpdate', {
    state: room.state,
    countdown: room.countdown,
    selectedMap: room.selectedMap,
    mode: room.mode
  });

  if (room.timer) clearInterval(room.timer);
  room.timer = setInterval(() => {
    room.countdown -= 1;
    if (room.countdown <= 0) {
      clearInterval(room.timer);
      room.timer = null;
      room.state = nextState;
      if (onComplete) onComplete();
      io.to(room.id).emit('phaseUpdate', {
        state: room.state,
        countdown: 0,
        selectedMap: room.selectedMap,
        maps: MAPS,
        mode: room.mode
      });
    } else {
      io.to(room.id).emit('phaseUpdate', {
        state: room.state,
        countdown: room.countdown,
        selectedMap: room.selectedMap,
        mode: room.mode
      });
    }
  }, 1000);
}

function assignNextSlot(room) {
  const used = Object.values(room.players).map(p => p.slot);
  if (room.mode === '2v2') {
    // 1(빨강), 3(파랑), 2(빨강), 4(파랑) 순서로 균형 배정
    for (const s of [1, 3, 2, 4]) {
      if (!used.includes(s)) return s;
    }
  }
  const max = MODE_CONFIG[room.mode].maxPlayers;
  for (let s = 1; s <= max; s++) {
    if (!used.includes(s)) return s;
  }
  return 1;
}

function emitLobbyPlayers(room) {
  io.to(room.id).emit('roomPlayersUpdate', {
    mode: room.mode,
    maxPlayers: MODE_CONFIG[room.mode].maxPlayers,
    players: Object.values(room.players).map(p => ({
      id: p.id,
      slot: p.slot,
      team: p.team,
      nickname: p.nickname,
      color: p.color
    }))
  });
}

io.on('connection', (socket) => {
  socket.emit('roomList', getRoomList());

  socket.on('getRooms', () => {
    socket.emit('roomList', getRoomList());
  });

  socket.on('createRoom', ({ name, password, mode, profile }) => {
    const validMode = MODE_CONFIG[mode] ? mode : '1v1';
    const roomId = 'room_' + Math.random().toString(36).substring(2, 8);
    const room = {
      id: roomId,
      name: (name || '이름 없는 방').trim().slice(0, 20),
      password: (password || '').trim(),
      mode: validMode,
      state: 'waiting',
      countdown: 0,
      timer: null,
      mapVotes: {},
      selectedMap: MAPS[0],
      players: {},
      teamScores: { 1: 0, 2: 0 },
      setNumber: 1,
      projectiles: [],
      slashes: [],
      effects: [],
      roundEndUntil: 0,
      roundBanner: '',
      pendingMatchOver: false,
      winnerName: ''
    };
    rooms[roomId] = room;
    joinRoom(socket, room, profile);
  });

  socket.on('joinRoom', ({ roomId, password, profile }) => {
    const room = rooms[roomId];
    if (!room) return socket.emit('roomError', '존재하지 않는 방입니다.');
    const maxPlayers = MODE_CONFIG[room.mode].maxPlayers;
    if (Object.keys(room.players).length >= maxPlayers) return socket.emit('roomError', '방이 가득 찼습니다.');
    if (room.state !== 'waiting') return socket.emit('roomError', '이미 게임이 진행 중인 방입니다.');
    if (room.password && room.password !== (password || '').trim()) {
      return socket.emit('roomError', '비밀번호가 일치하지 않습니다.');
    }
    joinRoom(socket, room, profile);
  });

  function joinRoom(socket, room, profile) {
    socket.join(room.id);
    socket.roomId = room.id;
    const slot = assignNextSlot(room);
    room.players[socket.id] = createPlayer(socket.id, room.mode, slot, profile);

    socket.emit('joinedRoom', {
      roomId: room.id,
      roomName: room.name,
      mode: room.mode,
      maxPlayers: MODE_CONFIG[room.mode].maxPlayers,
      slot,
      maps: MAPS
    });
    emitLobbyPlayers(room);
    broadcastRoomList();

    const maxPlayers = MODE_CONFIG[room.mode].maxPlayers;
    if (Object.keys(room.players).length === maxPlayers) {
      room.state = 'match_countdown';
      broadcastRoomList();
      startCountdown(room, 'map_vote', 3);
    }
  }

  // 2:2 대기실에서 팀 변경
  socket.on('switchTeam2v2', () => {
    const room = rooms[socket.roomId];
    if (!room || room.state !== 'waiting' || room.mode !== '2v2') return;
    const p = room.players[socket.id];
    if (!p) return;
    const targetSlots = p.team === 1 ? [3, 4] : [1, 2];
    const used = Object.values(room.players).map(pl => pl.slot);
    const freeSlot = targetSlots.find(s => !used.includes(s));
    if (freeSlot) {
      p.slot = freeSlot;
      p.team = getTeamBySlot('2v2', freeSlot);
      resetPlayerForSet(room, p);
      emitLobbyPlayers(room);
    }
  });

  // 맵 투표
  socket.on('voteMap', (mapId) => {
    const room = rooms[socket.roomId];
    if (!room || room.state !== 'map_vote') return;
    room.mapVotes[socket.id] = mapId;
    io.to(room.id).emit('voteUpdate', room.mapVotes);

    const playerIds = Object.keys(room.players);
    if (playerIds.every(id => room.mapVotes[id] !== undefined)) {
      const pool = playerIds.map(id => room.mapVotes[id]);
      const chosenId = pool[Math.floor(Math.random() * pool.length)];
      room.selectedMap = MAPS.find(m => m.id === chosenId) || MAPS[0];
      room.state = 'power_select';
      io.to(room.id).emit('phaseUpdate', {
        state: 'power_select',
        selectedMap: room.selectedMap,
        mode: room.mode
      });
    }
  });

  // 초능력 선택
  socket.on('selectPower', (powerType) => {
    const room = rooms[socket.roomId];
    if (!room || room.state !== 'power_select') return;
    const p = room.players[socket.id];
    if (!p) return;
    p.power = powerType;

    const allReady = Object.values(room.players).every(pl => pl.power !== null);
    if (allReady) {
      room.state = 'start_countdown';
      startCountdown(room, 'playing', 3, () => {
        room.setNumber = 1;
        room.teamScores = { 1: 0, 2: 0 };
        room.projectiles = [];
        room.slashes = [];
        room.effects = [];
        for (const id in room.players) {
          room.players[id].score = 0;
          resetPlayerForSet(room, room.players[id]);
        }
      });
    }
  });

  // 조작 입력
  socket.on('input', (inputs) => {
    const room = rooms[socket.roomId];
    if (!room || room.state !== 'playing') return;
    const p = room.players[socket.id];
    if (p && !p.dead) p.inputs = inputs;
  });

  // 속박 해제용 스페이스바 연타 (오직 스페이스바만 카운트)
  socket.on('bindMashSpace', () => {
    const room = rooms[socket.roomId];
    if (!room || room.state !== 'playing') return;
    const p = room.players[socket.id];
    if (!p || p.dead || p.bindState !== 'struggle') return;

    p.bindSpaceCount += 1;
    if (p.bindSpaceCount >= 10) {
      p.bindState = null;
      p.bindSpaceCount = 0;
    }
  });

  socket.on('aim', (angle) => {
    const room = rooms[socket.roomId];
    if (!room) return;
    const p = room.players[socket.id];
    if (p && room.state === 'playing' && p.bindState !== 'locked') {
      p.angle = angle;
    }
  });

  socket.on('switchWeapon', (weaponNum) => {
    const room = rooms[socket.roomId];
    if (!room || room.state !== 'playing') return;
    const p = room.players[socket.id];
    if (p && !p.dead && p.bindState !== 'locked' && [1, 2, 3].includes(weaponNum)) {
      p.weapon = weaponNum;
    }
  });

  socket.on('reload', () => {
    const room = rooms[socket.roomId];
    if (!room || room.state !== 'playing') return;
    const p = room.players[socket.id];
    if (p && !p.dead && p.bindState !== 'locked' && p.weapon === 2 && !p.reloading && p.ammo < p.maxAmmo) {
      p.reloading = true;
      p.reloadEndTime = Date.now() + 1500;
    }
  });

  socket.on('useWeapon', () => {
    const room = rooms[socket.roomId];
    if (!room || room.state !== 'playing') return;
    const p = room.players[socket.id];
    // 속박 2단계('locked') 상태에서는 공격 불가! (1단계 'struggle'에서는 공격 가능)
    if (!p || p.dead || p.bindState === 'locked') return;

    const now = Date.now();
    const blocks = room.selectedMap.blocks;

    // 1번: 칼
    if (p.weapon === 1) {
      if (now - p.lastKnifeTime < 350) return;
      p.lastKnifeTime = now;
      room.slashes.push({ x: p.x, y: p.y, angle: p.angle, ownerId: p.id, endTime: now + 180 });

      for (const id in room.players) {
        const target = room.players[id];
        if (!isEnemy(room, p, target) || target.dead) continue;
        const dx = target.x - p.x;
        const dy = target.y - p.y;
        if (Math.hypot(dx, dy) < 78) {
          let diff = Math.abs(Math.atan2(dy, dx) - p.angle);
          if (diff > Math.PI) diff = Math.PI * 2 - diff;
          if (diff < 1.1) {
            damagePlayer(room, target, p, 22, now, target.x, target.y);
            if (room.state !== 'playing') break;
          }
        }
      }
    }
    // 2번: 권총
    else if (p.weapon === 2) {
      if (p.reloading || now - p.lastPistolTime < 260) return;
      if (p.ammo <= 0) {
        p.reloading = true;
        p.reloadEndTime = now + 1500;
        return;
      }
      p.lastPistolTime = now;
      p.ammo -= 1;
      room.projectiles.push({
        type: 'bullet',
        x: p.x + Math.cos(p.angle) * 24,
        y: p.y + Math.sin(p.angle) * 24,
        vx: Math.cos(p.angle) * 14,
        vy: Math.sin(p.angle) * 14,
        size: 8,
        damage: 16,
        ownerId: p.id,
        color: '#fee440'
      });
    }
    // 3번: 초능력 5종
    else if (p.weapon === 3) {
      // 1) 파이어볼
      if (p.power === 'fireball') {
        if (now - p.lastPowerTime < 8000) return;
        p.lastPowerTime = now;
        room.projectiles.push({
          type: 'fireball',
          x: p.x + Math.cos(p.angle) * 28,
          y: p.y + Math.sin(p.angle) * 28,
          vx: Math.cos(p.angle) * 8.5,
          vy: Math.sin(p.angle) * 8.5,
          size: 22,
          damage: 45,
          ownerId: p.id,
          color: '#ff5500'
        });
      }
      // 2) 보호막
      else if (p.power === 'shield') {
        if (now - p.lastPowerTime < 12000) return;
        p.lastPowerTime = now;
        p.shieldHp = 30;
      }
      // 3) 순간이동
      else if (p.power === 'blink') {
        if (now - p.lastPowerTime < 7000) return;
        p.lastPowerTime = now;

        const stepX = Math.cos(p.angle) * 16;
        const stepY = Math.sin(p.angle) * 16;
        for (let s = 0; s < 12; s++) {
          const nx = Math.max(HALF, Math.min(MAP_WIDTH - HALF, p.x + stepX));
          const ny = Math.max(HALF, Math.min(GROUND_Y - HALF, p.y + stepY));
          if (collidesWithBlocks(nx, ny, HALF, blocks)) break;
          p.x = nx;
          p.y = ny;
        }
        p.vy = 0;

        room.effects.push({
          type: 'blink_flame',
          x: p.x,
          y: p.y,
          createdAt: now,
          duration: 500
        });

        const MAX_RANGE = 170;
        for (const id in room.players) {
          const target = room.players[id];
          if (!isEnemy(room, p, target) || target.dead) continue;
          const dist = Math.hypot(target.x - p.x, target.y - p.y);
          if (dist <= MAX_RANGE) {
            let dmg = 7;
            if (dist <= 45) dmg = 70;
            else if (dist <= 105) dmg = Math.round(70 - ((dist - 45) / 60) * 50);
            else dmg = Math.round(20 - ((dist - 105) / 65) * 13);
            damagePlayer(room, target, p, dmg, now, target.x, target.y);
            if (room.state !== 'playing') break;
          }
        }
      }
      // 4) 속박 (쿨타임 15초, 5초 내 스페이스 10회 미달 시 추가 5초 회색 + 이동/공격 불가)
      else if (p.power === 'bind') {
        if (now - p.lastPowerTime < 15000) return;
        // 가장 가까운 적 탐색
        let nearest = null;
        let minDist = Infinity;
        for (const id in room.players) {
          const target = room.players[id];
          if (!isEnemy(room, p, target) || target.dead) continue;
          const d = Math.hypot(target.x - p.x, target.y - p.y);
          if (d < minDist) {
            minDist = d;
            nearest = target;
          }
        }
        if (!nearest) return;

        p.lastPowerTime = now;
        nearest.bindState = 'struggle';
        nearest.bindStartTime = now;
        nearest.bindEndTime = now + 5000;
        nearest.bindSpaceCount = 0;
        nearest.vx = 0;

        room.effects.push({
          type: 'bind_cast',
          x: nearest.x,
          y: nearest.y,
          createdAt: now,
          duration: 450
        });
      }
      // 5) 투명화 (쿨타임 15초, 5초 지속)
      else if (p.power === 'stealth') {
        if (now - p.lastPowerTime < 15000) return;
        p.lastPowerTime = now;
        p.stealthEndTime = now + 5000;
        room.effects.push({
          type: 'stealth_smoke',
          x: p.x,
          y: p.y,
          createdAt: now,
          duration: 400
        });
      }
    }
  });

  // 재경기 (맵 투표부터 다시)
  socket.on('restart', () => {
    const room = rooms[socket.roomId];
    if (!room) return;
    room.mapVotes = {};
    room.projectiles = [];
    room.slashes = [];
    room.effects = [];
    room.teamScores = { 1: 0, 2: 0 };
    room.setNumber = 1;
    for (const id in room.players) {
      room.players[id].power = null;
      room.players[id].score = 0;
      resetPlayerForSet(room, room.players[id]);
    }
    room.state = 'map_vote';
    io.to(room.id).emit('phaseUpdate', {
      state: 'map_vote',
      maps: MAPS,
      mode: room.mode
    });
  });

  function leaveCurrentRoom() {
    const roomId = socket.roomId;
    if (!roomId || !rooms[roomId]) return;
    const room = rooms[roomId];
    delete room.players[socket.id];
    socket.leave(roomId);
    socket.roomId = null;

    if (room.timer) {
      clearInterval(room.timer);
      room.timer = null;
    }

    if (Object.keys(room.players).length === 0) {
      delete rooms[roomId];
    } else {
      room.state = 'waiting';
      room.mapVotes = {};
      room.teamScores = { 1: 0, 2: 0 };
      for (const id in room.players) {
        room.players[id].power = null;
        room.players[id].score = 0;
        resetPlayerForSet(room, room.players[id]);
      }
      emitLobbyPlayers(room);
      io.to(roomId).emit('opponentLeft');
    }
    broadcastRoomList();
  }

  socket.on('leaveRoom', leaveCurrentRoom);
  socket.on('disconnect', leaveCurrentRoom);
});

setInterval(() => {
  const now = Date.now();

  for (const roomId in rooms) {
    const room = rooms[roomId];
    if (!['playing', 'round_end', 'gameover'].includes(room.state)) continue;

    // 2초 마지막 공격 정지 연출 종료 처리
    if (room.state === 'round_end' && now >= room.roundEndUntil) {
      if (room.pendingMatchOver) {
        room.state = 'gameover';
      } else {
        room.setNumber += 1;
        room.projectiles = [];
        room.slashes = [];
        room.effects = [];
        for (const id in room.players) {
          resetPlayerForSet(room, room.players[id]);
        }
        room.state = 'playing';
      }
    }

    const { platforms, blocks } = room.selectedMap;

    // 'playing' 상태일 때만 플레이어 이동 및 공격 판정 실행 ('round_end' 시 정지!)
    if (room.state === 'playing') {
      for (const id in room.players) {
        const p = room.players[id];
        if (p.dead) continue;

        // 속박 상태 타이머 체크
        if (p.bindState === 'struggle' && now >= p.bindEndTime) {
          // 5초 안에 스페이스 10번 못 누름 -> 자물쇠 잠김 + 5초 회색 + 이동/공격 불가
          p.bindState = 'locked';
          p.bindStartTime = now;
          p.bindEndTime = now + 5000;
        } else if (p.bindState === 'locked' && now >= p.bindEndTime) {
          p.bindState = null;
          p.bindSpaceCount = 0;
        }

        if (p.shieldHp > 0) {
          p.shieldHp = Math.max(0, p.shieldHp - 1 / 60);
        }

        if (p.reloading && now >= p.reloadEndTime) {
          p.reloading = false;
          p.ammo = p.maxAmmo;
        }

        const isBound = p.bindState !== null; // struggle과 locked 둘 다 이동 불가!
        const speed = p.weapon === 1 ? 6.5 : 4.5;
        let moveX = 0;
        if (!isBound) {
          if (p.inputs.left) moveX -= speed;
          if (p.inputs.right) moveX += speed;
        }

        const totalDx = moveX + (isBound ? 0 : p.vx);
        p.vx *= 0.85;
        if (Math.abs(p.vx) < 0.2) p.vx = 0;

        p.x = Math.max(HALF, Math.min(MAP_WIDTH - HALF, p.x + totalDx));
        const hitX = collidesWithBlocks(p.x, p.y, HALF, blocks);
        if (hitX) {
          if (totalDx > 0) p.x = hitX.x - HALF;
          else if (totalDx < 0) p.x = hitX.x + hitX.w + HALF;
          p.vx = 0;
        }

        if (!isBound && p.inputs.jump && p.onGround) {
          p.vy = JUMP_FORCE;
          p.onGround = false;
        }

        if (!isBound && p.inputs.down && !p.onGround) {
          p.vy = Math.max(p.vy, FAST_FALL_SPEED);
        }

        const prevBottom = p.y + HALF;
        p.vy += GRAVITY;
        p.y += p.vy;
        p.onGround = false;

        const hitY = collidesWithBlocks(p.x, p.y, HALF, blocks);
        if (hitY) {
          if (p.vy > 0) {
            p.y = hitY.y - HALF;
            p.vy = 0;
            p.onGround = true;
          } else if (p.vy < 0) {
            p.y = hitY.y + hitY.h + HALF;
            p.vy = 0;
          }
        }

        if (p.vy >= 0) {
          for (const plat of platforms) {
            const withinX = p.x + HALF > plat.x && p.x - HALF < plat.x + plat.w;
            if (withinX && prevBottom <= plat.y + 4 && p.y + HALF >= plat.y) {
              p.y = plat.y - HALF;
              p.vy = 0;
              p.onGround = true;
            }
          }
        }

        if (p.y >= GROUND_Y - HALF) {
          p.y = GROUND_Y - HALF;
          p.vy = 0;
          p.onGround = true;
        }
        if (p.y < HALF) {
          p.y = HALF;
          p.vy = 0;
        }
      }

      // 발사체 이동 및 충돌
      for (let i = room.projectiles.length - 1; i >= 0; i--) {
        const b = room.projectiles[i];
        b.x += b.vx;
        b.y += b.vy;

        if (
          b.x < 0 || b.x > MAP_WIDTH || b.y < 0 || b.y > GROUND_Y ||
          collidesWithBlocks(b.x, b.y, b.size / 2, blocks)
        ) {
          if (b.type === 'fireball') {
            room.effects.push({ type: 'fire_explode', x: b.x, y: b.y, createdAt: now, duration: 400 });
          }
          room.projectiles.splice(i, 1);
          continue;
        }

        const shooter = room.players[b.ownerId];
        for (const id in room.players) {
          const target = room.players[id];
          if (!isEnemy(room, shooter, target) || target.dead) continue;

          if (
            Math.abs(target.x - b.x) < HALF + b.size / 2 &&
            Math.abs(target.y - b.y) < HALF + b.size / 2
          ) {
            if (b.type === 'fireball') {
              const kbAngle = Math.atan2(target.y - b.y, target.x - b.x);
              target.vx = Math.cos(kbAngle) * 16;
              target.vy = Math.sin(kbAngle) * 7 - 3;
              target.onGround = false;
              room.effects.push({ type: 'fire_explode', x: b.x, y: b.y, createdAt: now, duration: 500 });
            }
            damagePlayer(room, target, shooter, b.damage, now, b.x, b.y);
            room.projectiles.splice(i, 1);
            break;
          }
        }
        if (room.state !== 'playing') break;
      }
    }

    room.slashes = room.slashes.filter(s => s.endTime > now);
    room.effects = room.effects.filter(e => now - e.createdAt < e.duration);

    io.to(room.id).emit('state', {
      mode: room.mode,
      setNumber: room.setNumber,
      teamScores: room.teamScores,
      players: room.players,
      projectiles: room.projectiles,
      slashes: room.slashes,
      effects: room.effects,
      map: room.selectedMap,
      roundEnd: room.state === 'round_end',
      roundBanner: room.roundBanner,
      gameOver: room.state === 'gameover',
      winnerName: room.winnerName,
      now
    });
  }
}, 1000 / 60);

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`RETRO ARENA 서버 실행 중! 포트: ${PORT}`);
});