const express = require("express");

const router = express.Router();

const {
    recordVisit
} = require("../controllers/visits.controller");


router.post("/", recordVisit);


module.exports = router;