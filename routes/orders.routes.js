const express = require("express");
const router = express.Router();

const pool = require("../config/db");

const nodemailer = require("nodemailer");

/* =========================================
   EMAIL CONFIGURATION
========================================= */

const transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT || 465),
    secure: true,

    auth: {
        user: process.env.EMAIL_USER,
        pass: process.env.EMAIL_PASSWORD
    }
});


/* =========================================
   SEND NEW ORDER NOTIFICATION
========================================= */

async function sendNewOrderNotification(order, cart) {

    const productsList = cart.map(item => {
        return `
            ${item.product_name}
            Quantité : ${item.quantity}
            Prix unitaire : ${Number(item.new_price).toLocaleString("fr-FR")} FCFA
        `;
    }).join("\n\n");

    await transporter.sendMail({

        from: `"A.M.W Divers Sénégal" <${process.env.EMAIL_USER}>`,

        to: "a.m.wague02@gmail.com",

        subject: `Nouvelle commande reçue - ${order.reference}`,

        text: `
NOUVELLE COMMANDE A.M.W

Référence : ${order.reference}

CLIENT
Nom : ${order.first_name} ${order.last_name}
Téléphone : ${order.phone}
Email : ${order.email || "Non renseigné"}

LIVRAISON
Mode : ${order.delivery_method}
Adresse : ${order.address || "Retrait en magasin"}
Ville : ${order.city || "Non renseignée"}
Quartier : ${order.district || "Non renseigné"}

PAIEMENT
Mode : ${order.payment_method}

PRODUITS
${productsList}

MONTANT TOTAL
${Number(order.total).toLocaleString("fr-FR")} FCFA

Statut : ${order.status}
        `
    });
}

const jwt = require("jsonwebtoken");

function authenticateToken(req, res, next) {

    const authHeader =
        req.headers.authorization;

    const token =
        authHeader &&
        authHeader.startsWith("Bearer ")
            ? authHeader.split(" ")[1]
            : null;

    if (!token) {

        return res.status(401).json({
            success: false,
            message: "Veuillez vous connecter."
        });

    }

    jwt.verify(
        token,
        process.env.JWT_SECRET,
        (err, user) => {

            if (err) {

                return res.status(403).json({
                    success: false,
                    message: "Session invalide."
                });

            }

            req.user = user;

            next();

        }
    );

}


function optionalAuthenticateToken(req, res, next) {
    const authHeader = req.headers.authorization;

    const token =
        authHeader && authHeader.startsWith("Bearer ")
            ? authHeader.split(" ")[1]
            : null;

    // Aucun token : commande invitée autorisée
    if (!token) {
        req.user = null;
        return next();
    }

    // Un token fourni mais invalide doit être refusé
    jwt.verify(token, process.env.JWT_SECRET, (err, user) => {
        if (err) {
            return res.status(403).json({
                success: false,
                message: "Session invalide."
            });
        }

        req.user = user;
        next();
    });
}

function getGuestOrderAccess(req, res, next) {
    const { reference, phone } = req.query;

    if (!reference || !phone) {
        return res.status(400).json({
            success: false,
            message: "Référence et téléphone obligatoires."
        });
    }

    req.guestOrderReference = reference.trim();
    req.guestOrderPhone = phone.trim();

    next();
}



/* =====================================================
   CREATE ORDER
   POST /api/orders
===================================================== */

router.post(
    "/",
    optionalAuthenticateToken,
    async (req, res) => {

        const client = await pool.connect();

        try {

            const userId = req.user?.id || null;

            const {
                firstName,
                lastName,
                phone,
                email,
                deliveryMethod,
                address,
                city,
                district,
                paymentMethod,
                items
            } = req.body;


            /* =========================================
               VALIDATION
            ========================================== */

            if (
                !firstName ||
                !lastName ||
                !phone ||
                !deliveryMethod ||
                !paymentMethod
            ) {

                return res.status(400).json({
                    success: false,
                    message:
                        "Veuillez remplir les informations obligatoires."
                });

            }


            if (
                deliveryMethod === "home" &&
                (!address || !city)
            ) {

                return res.status(400).json({
                    success: false,
                    message:
                        "Veuillez renseigner votre adresse de livraison."
                });

            }
                        
            /* =========================================
            GET CART — CLIENT OU INVITÉ
            ========================================= */

            let cart = [];

            if (userId) {
                // Client connecté : panier stocké en base
                const cartResult = await client.query(
                    `
                    SELECT
                        c.offer_id,
                        c.quantity,
                        o.product_name,
                        o.new_price,
                        COALESCE(
                            (
                                SELECT oi.image_url
                                FROM offer_images oi
                                WHERE oi.offer_id = o.id
                                ORDER BY oi.is_main DESC, oi.sort_order ASC
                                LIMIT 1
                            ),
                            'amw.png'
                        ) AS image_url
                    FROM cart_items c
                    INNER JOIN carts ca ON ca.id = c.cart_id
                    INNER JOIN offers o ON o.id = c.offer_id
                    WHERE ca.user_id = $1
                    ORDER BY c.created_at ASC
                    `,
                    [userId]
                );

                cart = cartResult.rows;

            } else {
                // Invité : produits envoyés depuis amwCart
                if (!Array.isArray(items) || items.length === 0) {
                    return res.status(400).json({
                        success: false,
                        message: "Votre panier est vide."
                    });
                }

                const requestedItems = items.map(item => ({
                    offerId: Number(item.offerId),
                    quantity: Number(item.quantity)
                }));

                const invalidItem = requestedItems.some(item =>
                    !Number.isSafeInteger(item.offerId) ||
                    item.offerId <= 0 ||
                    !Number.isSafeInteger(item.quantity) ||
                    item.quantity <= 0 ||
                    item.quantity > 100
                );

                if (invalidItem) {
                    return res.status(400).json({
                        success: false,
                        message: "Les produits ou quantités envoyés sont invalides."
                    });
                }

                const offerIds = [
                    ...new Set(requestedItems.map(item => item.offerId))
                ];

                const offersResult = await client.query(
                    `
                    SELECT
                        o.id AS offer_id,
                        o.product_name,
                        o.new_price,
                        COALESCE(
                            (
                                SELECT oi.image_url
                                FROM offer_images oi
                                WHERE oi.offer_id = o.id
                                ORDER BY oi.is_main DESC, oi.sort_order ASC
                                LIMIT 1
                            ),
                            'amw.png'
                        ) AS image_url
                    FROM offers o
                    WHERE o.id = ANY($1::bigint[])
                    AND o.status = 'active'
                    `,
                    [offerIds]
                );

                const offersById = new Map(
                    offersResult.rows.map(offer => [
                        Number(offer.offer_id),
                        offer
                    ])
                );

                if (offersById.size !== offerIds.length) {
                    return res.status(400).json({
                        success: false,
                        message: "Un ou plusieurs produits sont introuvables."
                    });
                }

                cart = requestedItems.map(item => ({
                    ...offersById.get(item.offerId),
                    quantity: item.quantity
                }));
            }

            if (!cart.length) {
                return res.status(400).json({
                    success: false,
                    message: "Votre panier est vide."
                });
            }



            /* =========================================
               CALCUL TOTAL
            ========================================== */

            const subtotal = cart.reduce(
                (total, item) => {

                    return total +
                        Number(item.new_price || 0) *
                        Number(item.quantity || 1);

                },
                0
            );


            const deliveryPrice =
                deliveryMethod === "pickup"
                    ? 0
                    : 0;


            const total =
                subtotal + deliveryPrice;


            /* =========================================
               REFERENCE
            ========================================== */

            const referenceResult =
                await client.query(
                    `
                    SELECT
                        COALESCE(
                            MAX(id),
                            0
                        ) + 1 AS next_id
                    FROM orders
                    `
                );


            const nextId =
                Number(
                    referenceResult.rows[0].next_id
                );


            const year =
                new Date().getFullYear();


            const reference =
                `AMW-${year}-${String(nextId).padStart(6, "0")}`;


            /* =========================================
               TRANSACTION
            ========================================== */

            await client.query("BEGIN");


            /* =========================================
               CREATE ORDER
            ========================================== */

            const orderResult =
                await client.query(
                    `
                    INSERT INTO orders (
                        user_id,
                        reference,
                        first_name,
                        last_name,
                        phone,
                        email,
                        delivery_method,
                        address,
                        city,
                        district,
                        payment_method,
                        subtotal,
                        delivery_price,
                        total,
                        status
                    )

                    VALUES (
                        $1,
                        $2,
                        $3,
                        $4,
                        $5,
                        $6,
                        $7,
                        $8,
                        $9,
                        $10,
                        $11,
                        $12,
                        $13,
                        $14,
                        'pending'
                    )

                    RETURNING *
                    `,
                    [
                        userId,
                        reference,
                        firstName,
                        lastName,
                        phone,
                        email || null,
                        deliveryMethod,
                        deliveryMethod === "home"
                            ? address
                            : null,
                        deliveryMethod === "home"
                            ? city
                            : null,
                        deliveryMethod === "home"
                            ? district || null
                            : null,
                        paymentMethod,
                        subtotal,
                        deliveryPrice,
                        total
                    ]
                );


            const order =
                orderResult.rows[0];


            /* =========================================
               CREATE ORDER ITEMS
            ========================================== */

            for (const item of cart) {

                await client.query(
                    `
                    INSERT INTO order_items (
                        order_id,
                        offer_id,
                        product_name,
                        quantity,
                        unit_price,
                        image_url
                    )

                    VALUES (
                        $1,
                        $2,
                        $3,
                        $4,
                        $5,
                        $6
                    )
                    `,
                    [
                        order.id,
                        item.offer_id,
                        item.product_name,
                        item.quantity,
                        item.new_price,
                        item.image_url
                    ]
                );

            }

            /* =========================================
            COMMIT TRANSACTION
            ========================================= */

            await client.query("COMMIT");


            /* =========================================
            SEND EMAIL NOTIFICATION
            ========================================= */

            try {

                await sendNewOrderNotification(order, cart);

                console.log(
                    "NEW ORDER EMAIL SENT:",
                    order.reference
                );

            } catch (emailError) {

                console.error(
                    "NEW ORDER EMAIL ERROR:",
                    emailError
                );

            }


            /* =========================================
            RESPONSE
            ========================================= */

            res.status(201).json({

                success: true,

                message:
                    "Votre commande a été enregistrée avec succès.",

                order: {

                    id: order.id,

                    reference:
                        order.reference,

                    status:
                        order.status,

                    total:
                        Number(order.total),

                    created_at:
                        order.created_at

                }

            });

        }


        catch (error) {

            await client.query("ROLLBACK");

            console.error(
                "CREATE ORDER ERROR:",
                error
            );

            res.status(500).json({

                success: false,

                message:
                    "Erreur lors de la création de la commande."

            });

        }


        finally {

            client.release();

        }

    }
);


// GET /api/orders/guest-order?reference=...&phone=...
router.get(
    "/guest-order",
    getGuestOrderAccess,
    async (req, res) => {
        try {
            const result = await pool.query(
                `SELECT id, reference, first_name, last_name,
                        phone, email, delivery_method, address,
                        city, district, payment_method, subtotal,
                        delivery_price, total, status, created_at
                 FROM orders
                 WHERE reference = $1
                   AND phone = $2
                   AND user_id IS NULL`,
                [
                    req.guestOrderReference,
                    req.guestOrderPhone
                ]
            );

            if (!result.rows.length) {
                return res.status(404).json({
                    success: false,
                    message: "Commande introuvable ou informations incorrectes."
                });
            }

            const order = result.rows[0];

            const items = await pool.query(
                `SELECT product_name, quantity, unit_price, image_url
                 FROM order_items
                 WHERE order_id = $1
                 ORDER BY id ASC`,
                [order.id]
            );

            res.json({
                success: true,
                order: {
                    id: Number(order.id),
                    reference: order.reference,
                    date: order.created_at,
                    status: order.status,
                    total: Number(order.total),
                    payment: order.payment_method,
                    delivery: order.delivery_method,
                    address: [
                        order.city,
                        order.district,
                        order.address
                    ].filter(Boolean).join(", "),
                    products: items.rows.map(item => ({
                        name: item.product_name,
                        quantity: Number(item.quantity),
                        price: Number(item.unit_price),
                        image: item.image_url || "amw.png"
                    }))
                }
            });
        } catch (error) {
            console.error("GUEST ORDER ERROR:", error);

            res.status(500).json({
                success: false,
                message: "Impossible de charger la commande."
            });
        }
    }
);


/* =====================================================
   GET MY ORDERS
   GET /api/orders/my-orders
===================================================== */

router.get(
    "/my-orders",
    authenticateToken,
    async (req, res) => {

        try {

            const userId =
                req.user.id;


            const ordersResult =
                await pool.query(
                    `
                    SELECT
                        *
                    FROM orders

                    WHERE user_id = $1

                    ORDER BY created_at DESC
                    `,
                    [userId]
                );


            const orders =
                ordersResult.rows;


            const result = [];


            for (const order of orders) {


                const itemsResult =
                    await pool.query(
                        `
                        SELECT
                            oi.id,
                            oi.offer_id,
                            oi.product_name,
                            oi.quantity,
                            oi.unit_price,
                            oi.image_url

                        FROM order_items oi

                        WHERE oi.order_id = $1

                        ORDER BY oi.id ASC
                        `,
                        [order.id]
                    );


                result.push({

                    id:
                        Number(order.id),

                    reference:
                        order.reference,

                    date:
                        order.created_at,

                    status:
                        order.status,

                    total:
                        Number(order.total),

                    subtotal:
                        Number(order.subtotal),

                    deliveryPrice:
                        Number(order.delivery_price),

                    payment:
                        order.payment_method,

                    delivery:
                        order.delivery_method === "pickup"
                            ? "Retrait en magasin"
                            : "Livraison à domicile",

                    address:
                        order.delivery_method === "pickup"
                            ? "Retrait en magasin"
                            : [
                                order.city,
                                order.district,
                                order.address
                            ]
                            .filter(Boolean)
                            .join(", "),

                    customer: {

                        firstName:
                            order.first_name,

                        lastName:
                            order.last_name,

                        phone:
                            order.phone,

                        email:
                            order.email

                    },

                    products:
                        itemsResult.rows.map(item => ({

                            id:
                                Number(item.id),

                            offerId:
                                item.offer_id
                                    ? Number(item.offer_id)
                                    : null,

                            name:
                                item.product_name,

                            quantity:
                                Number(item.quantity),

                            price:
                                Number(item.unit_price),

                            image:
                                item.image_url ||
                                "amw.png"

                        }))

                });

            }


            res.json(result);

        }


        catch (error) {

            console.error(
                "GET MY ORDERS ERROR:",
                error
            );

            res.status(500).json({

                success: false,

                message:
                    "Impossible de charger vos commandes."

            });

        }

    }
);


module.exports = router;