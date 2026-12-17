// Run the tracker on your own computer:  npm start  ->  http://localhost:3000
const app = require('./app');

const PORT = process.env.PORT || 3000;

app.listen(PORT, () => console.log(`BCS tracker running at http://localhost:${PORT}`));

// Connect right away so you see the result in the terminal.
app.connectDB().catch((err) => console.error('MongoDB connection failed:', err.message));
