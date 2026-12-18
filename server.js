// Step 2: this only serves the website. Step 3 adds the booking API.
const express = require('express');
const path = require('path');
const app = express();
const PORT = process.env.PORT || 3000;
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));
app.listen(PORT, () => console.log(`Wann Barber’s running at http://localhost:${PORT}`));
