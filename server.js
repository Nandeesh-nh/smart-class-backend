import express from 'express';
import { createServer } from 'http';
import { Server } from 'socket.io';
import cors from 'cors';
import Database from 'better-sqlite3';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { writeFileSync } from 'fs';
import XLSX from 'xlsx';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const app = express();
const httpServer = createServer(app);
const io = new Server(httpServer, {
  cors: {
    origin: "*",
    methods: ["GET", "POST"]
  }
});

app.use(cors());
app.use(express.json());

// Initialize SQLite database
const db = new Database(join(__dirname, 'smartclass.db'));

// Create tables
db.exec(`
  CREATE TABLE IF NOT EXISTS teachers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT UNIQUE NOT NULL,
    phone TEXT NOT NULL,
    password TEXT NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS students (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    usn TEXT UNIQUE NOT NULL,
    password TEXT NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    room_id TEXT UNIQUE NOT NULL,
    room_name TEXT NOT NULL,
    teacher_id INTEGER NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    ended_at DATETIME,
    FOREIGN KEY (teacher_id) REFERENCES teachers(id)
  );

  CREATE TABLE IF NOT EXISTS attendance (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id INTEGER NOT NULL,
    student_id INTEGER NOT NULL,
    student_usn TEXT NOT NULL,
    student_name TEXT NOT NULL,
    timestamp DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (session_id) REFERENCES sessions(id),
    FOREIGN KEY (student_id) REFERENCES students(id)
  );

  CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id INTEGER NOT NULL,
    student_id INTEGER,
    teacher_id INTEGER,
    student_usn TEXT,
    sender_name TEXT NOT NULL,
    message TEXT NOT NULL,
    is_anonymous INTEGER DEFAULT 0,
    is_teacher INTEGER DEFAULT 0,
    timestamp DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (session_id) REFERENCES sessions(id),
    FOREIGN KEY (student_id) REFERENCES students(id),
    FOREIGN KEY (teacher_id) REFERENCES teachers(id)
  );
`);

const JWT_SECRET = 'smartclass_secret_key_change_in_production';

// Auth routes
app.post('/api/register/teacher', async (req, res) => {
  try {
    const { username, phone, password } = req.body;
    if (!username || !phone || !password) {
      return res.status(400).json({ error: 'All fields are required' });
    }

    const hashedPassword = await bcrypt.hash(password, 10);
    const stmt = db.prepare('INSERT INTO teachers (username, phone, password) VALUES (?, ?, ?)');
    stmt.run(username, phone, hashedPassword);

    res.json({ success: true, message: 'Teacher registered successfully' });
  } catch (error) {
    if (error.message.includes('UNIQUE constraint')) {
      res.status(400).json({ error: 'Username already exists' });
    } else {
      res.status(500).json({ error: 'Registration failed' });
    }
  }
});

app.post('/api/register/student', async (req, res) => {
  try {
    const { name, usn, password } = req.body;
    if (!name || !usn || !password) {
      return res.status(400).json({ error: 'All fields are required' });
    }

    const hashedPassword = await bcrypt.hash(password, 10);
    const stmt = db.prepare('INSERT INTO students (name, usn, password) VALUES (?, ?, ?)');
    stmt.run(name, usn, hashedPassword);

    res.json({ success: true, message: 'Student registered successfully' });
  } catch (error) {
    if (error.message.includes('UNIQUE constraint')) {
      res.status(400).json({ error: 'USN already exists' });
    } else {
      res.status(500).json({ error: 'Registration failed' });
    }
  }
});

app.post('/api/login/teacher', async (req, res) => {
  try {
    const { username, password } = req.body;
    const teacher = db.prepare('SELECT * FROM teachers WHERE username = ?').get(username);

    if (!teacher || !(await bcrypt.compare(password, teacher.password))) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    const token = jwt.sign({ id: teacher.id, role: 'teacher' }, JWT_SECRET);
    res.json({ success: true, token, user: { id: teacher.id, username: teacher.username, role: 'teacher' } });
  } catch (error) {
    res.status(500).json({ error: 'Login failed' });
  }
});

app.post('/api/login/student', async (req, res) => {
  try {
    const { usn, password } = req.body;
    const student = db.prepare('SELECT * FROM students WHERE usn = ?').get(usn);

    if (!student || !(await bcrypt.compare(password, student.password))) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    const token = jwt.sign({ id: student.id, role: 'student' }, JWT_SECRET);
    res.json({ success: true, token, user: { id: student.id, name: student.name, usn: student.usn, role: 'student' } });
  } catch (error) {
    res.status(500).json({ error: 'Login failed' });
  }
});

app.post('/api/sessions', (req, res) => {
  try {
    const { roomId, roomName, teacherId } = req.body;
    if (!roomId || !roomName || !teacherId) {
      return res.status(400).json({ error: 'All fields are required' });
    }

    const stmt = db.prepare('INSERT INTO sessions (room_id, room_name, teacher_id) VALUES (?, ?, ?)');
    const result = stmt.run(roomId, roomName, teacherId);
    
    res.json({ success: true, sessionId: result.lastInsertRowid });
  } catch (error) {
    if (error.message.includes('UNIQUE constraint')) {
      res.status(400).json({ error: 'Room ID already exists' });
    } else {
      res.status(500).json({ error: 'Session creation failed' });
    }
  }
});

app.get('/api/session/:roomId', (req, res) => {
  const { roomId } = req.params;
  console.log(roomId);
  const session = db.prepare(`
    SELECT s.*, t.username as teacher_name 
    FROM sessions s 
    JOIN teachers t ON s.teacher_id = t.id 
    WHERE s.room_id = ? AND s.ended_at IS NULL
  `).get(roomId);
  console.log(session);

  if (!session) {
    return res.status(404).json({ error: 'Session not found' });
  }

  res.json({ success: true, session });
});

app.get('/api/sessions/room/:roomId', (req, res) => {
  const { roomId } = req.params;
  const session = db.prepare(`
    SELECT s.*, t.username as teacher_name 
    FROM sessions s 
    JOIN teachers t ON s.teacher_id = t.id 
    WHERE s.room_id = ? AND s.ended_at IS NULL
  `).get(roomId);

  if (!session) {
    return res.status(404).json({ error: 'Session not found' });
  }

  res.json({ success: true, session });
});

app.get('/api/attendance/:sessionId/export', (req, res) => {
  const { sessionId } = req.params;
  const { format } = req.query;

  const attendance = db.prepare(`
    SELECT student_usn, student_name, timestamp 
    FROM attendance 
    WHERE session_id = ? 
    ORDER BY timestamp
  `).all(sessionId);

  if (format === 'excel') {
    const ws = XLSX.utils.json_to_sheet(attendance);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Attendance');
    const buffer = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename=attendance_${sessionId}.xlsx`);
    res.send(buffer);
  } else {
    // CSV format
    const csv = ['USN,Name,Timestamp', ...attendance.map(a => `"${a.student_usn}","${a.student_name}","${a.timestamp}"`)].join('\n');
    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', `attachment; filename=attendance_${sessionId}.csv`);
    res.send(csv);
  }
});

// Socket.IO connection handling
const activeSessions = new Map(); // roomId -> { teacherId, roomName, students: Map, screenShareActive: boolean }

io.on('connection', (socket) => {
  console.log('Client connected:', socket.id);

  socket.on('teacher:create-session', ({ roomId, roomName, teacherId }) => {
    activeSessions.set(roomId, {
      teacherId,
      roomName,
      students: new Map(),
      screenShareActive: false,
      teacherSocketId: socket.id
    });
    socket.join(roomId);
    socket.emit('session:created', { roomId, roomName });
  });

  socket.on('teacher:start-screen-share', ({ roomId }) => {
    const session = activeSessions.get(roomId);
    if (session) {
      session.screenShareActive = true;
      socket.to(roomId).emit('screen-share:started');
    }
  });

  socket.on('teacher:stop-screen-share', ({ roomId }) => {
    const session = activeSessions.get(roomId);
    if (session) {
      session.screenShareActive = false;
      socket.to(roomId).emit('screen-share:stopped');
    }
  });

  socket.on('teacher:end-session', ({ roomId, sessionId }) => {
    const session = activeSessions.get(roomId);
    if (session) {
      if (sessionId) {
        const stmt = db.prepare('UPDATE sessions SET ended_at = CURRENT_TIMESTAMP WHERE id = ?');
        stmt.run(sessionId);
      }
      socket.to(roomId).emit('session:ended');
      activeSessions.delete(roomId);
    }
    socket.leave(roomId);
  });

  socket.on('student:join-session', ({ roomId, studentId, studentName, studentUsn }) => {
    const session = activeSessions.get(roomId);
    if (session) {
     
      session.students.set(socket.id, { studentId, studentName, studentUsn });
      socket.join(roomId);
      
      // Notify student about screen share status
      if (session.screenShareActive) {
        socket.emit('screen-share:active');
      }
      
      // Notify teacher about new student
      io.to(session.teacherSocketId).emit('student:joined', {
        studentId,
        studentName,
        studentUsn,
        socketId: socket.id
      });

      // Send current student list to teacher
      const studentsList = Array.from(session.students.entries()).map(([socketId, data]) => ({
        ...data,
        socketId
      }));
      io.to(session.teacherSocketId).emit('students:list', studentsList);
    } else {
      socket.emit('session:error', { error: 'Session not found' });
    }
  });

  socket.on('student:leave-session', ({ roomId }) => {
    const session = activeSessions.get(roomId);
    if (session) {
      session.students.delete(socket.id);
      const studentsList = Array.from(session.students.entries()).map(([socketId, data]) => ({
        ...data,
        socketId
      }));
      io.to(session.teacherSocketId).emit('students:list', studentsList);
    }
    socket.leave(roomId);
  });

  socket.on('attendance:take', ({ roomId, sessionId }) => {
    const session = activeSessions.get(roomId);
    if (session) {
      const studentsList = Array.from(session.students.values());
      studentsList.forEach(student => {
        const stmt = db.prepare(`
          INSERT INTO attendance (session_id, student_id, student_usn, student_name) 
          VALUES (?, ?, ?, ?)
        `);
        stmt.run(sessionId, student.studentId, student.studentUsn, student.studentName);
      });
      socket.emit('attendance:taken', { count: studentsList.length });
    }
  });

  socket.on('message:send', ({ roomId, studentId, teacherId, studentUsn, senderName, message, isAnonymous, role }) => {
    const session = activeSessions.get(roomId);
    if (session) {
      const sessionData = db.prepare('SELECT id FROM sessions WHERE room_id = ? AND ended_at IS NULL').get(roomId);
      if (sessionData) {
        const isTeacher = role === 'teacher';
        const stmt = db.prepare(`
          INSERT INTO messages (session_id, student_id, teacher_id, student_usn, sender_name, message, is_anonymous, is_teacher) 
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `);
        stmt.run(
          sessionData.id,
          isTeacher ? null : studentId,
          isTeacher ? teacherId : null,
          isTeacher ? null : studentUsn,
          senderName,
          message,
          isAnonymous ? 1 : 0,
          isTeacher ? 1 : 0
        );

        const displayName = (isAnonymous && !isTeacher) ? 'Anonymous' : senderName;
        io.to(roomId).emit('message:new', {
          senderName: displayName,
          studentUsn: (isAnonymous || isTeacher) ? null : studentUsn,
          message,
          isTeacher,
          timestamp: new Date().toISOString()
        });
      }
    }
  });

  // WebRTC signaling
  socket.on('webrtc:offer', ({ roomId, offer, to }) => {
    socket.to(to || roomId).emit('webrtc:offer', { offer, from: socket.id });
  });

  socket.on('webrtc:answer', ({ roomId, answer, to }) => {
    socket.to(to || roomId).emit('webrtc:answer', { answer, from: socket.id });
  });

  socket.on('webrtc:ice-candidate', ({ roomId, candidate, to }) => {
    socket.to(to || roomId).emit('webrtc:ice-candidate', { candidate, from: socket.id });
  });

  socket.on('disconnect', () => {
    // Clean up student from sessions
    for (const [roomId, session] of activeSessions.entries()) {
      if (session.students.has(socket.id)) {
        session.students.delete(socket.id);
        const studentsList = Array.from(session.students.entries()).map(([socketId, data]) => ({
          ...data,
          socketId
        }));
        io.to(session.teacherSocketId).emit('students:list', studentsList);
      }
      if (session.teacherSocketId === socket.id) {
        activeSessions.delete(roomId);
        socket.to(roomId).emit('session:ended');
      }
    }
  });
});

const PORT = process.env.PORT || 3001;
httpServer.listen(PORT, '0.0.0.0', () => {
  console.log(`Server running on http://0.0.0.0:${PORT}`);
});

