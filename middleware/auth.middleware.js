const jwt = require("jsonwebtoken");

function authenticate(req, res, next) {

    try {

        const authHeader = req.headers.authorization;

        if (!authHeader || !authHeader.startsWith("Bearer ")) {
            return res.status(401).json({
                success: false,
                message: "Authentification requise."
            });
        }

        if (!process.env.JWT_SECRET) {
            return res.status(500).json({
                success: false,
                message: "Erreur de configuration du serveur."
            });
        }

        const token = authHeader.split(" ")[1];

        const decoded = jwt.verify(
            token,
            process.env.JWT_SECRET
        );

        req.user = decoded;

        next();

    } catch (error) {

        return res.status(401).json({
            success: false,
            message: "Token invalide ou expiré."
        });

    }
}


// ADMIN ACCESS
function requireAdmin(req, res, next) {

    if (
        !req.user ||
        req.user.role !== "admin"
    ) {
        return res.status(403).json({
            success: false,
            message: "Accès réservé à l'administrateur."
        });
    }

    next();
}


// CUSTOMER / USER ACCESS
function requireUser(req, res, next) {

    const allowedRoles = [
        "customer",
        "user",
        "admin"
    ];

    if (
        !req.user ||
        !allowedRoles.includes(req.user.role)
    ) {
        return res.status(403).json({
            success: false,
            message: "Accès réservé aux utilisateurs connectés."
        });
    }

    next();
}


module.exports = {
    authenticate,
    requireAdmin,
    requireUser
};

"use strict";

const jwt = require("jsonwebtoken");

function authenticate(req, res, next) {

    try {

        const authHeader = req.headers.authorization;

        if (!authHeader || !authHeader.startsWith("Bearer ")) {
            return res.status(401).json({
                success: false,
                message: "Authentification requise."
            });
        }

        if (!process.env.JWT_SECRET) {
            return res.status(500).json({
                success: false,
                message: "Erreur de configuration du serveur."
            });
        }

        const token = authHeader.split(" ")[1];

        const decoded = jwt.verify(
            token,
            process.env.JWT_SECRET
        );

        req.user = decoded;

        next();

    } catch (error) {

        return res.status(401).json({
            success: false,
            message: "Token invalide ou expiré."
        });

    }
}


// ADMIN ACCESS
function requireAdmin(req, res, next) {

    if (
        !req.user ||
        req.user.role !== "admin"
    ) {
        return res.status(403).json({
            success: false,
            message: "Accès réservé à l'administrateur."
        });
    }

    next();
}


// CUSTOMER / USER ACCESS
function requireUser(req, res, next) {

    const allowedRoles = [
        "customer",
        "user",
        "admin"
    ];

    if (
        !req.user ||
        !allowedRoles.includes(req.user.role)
    ) {
        return res.status(403).json({
            success: false,
            message: "Accès réservé aux utilisateurs connectés."
        });
    }

    next();
}


module.exports = {
    authenticate,
    requireAdmin,
    requireUser
};
