const pool = require("../config/db");
const cloudinary = require("../services/cloudinary.service");
const { Readable } = require("stream");
const bcrypt = require("bcrypt");


function generateReference(id) {

    const year = new Date().getFullYear();

    return `AMW-${year}-${String(id).padStart(6, "0")}`;

}

function parseCategories(categories, category) {

    let result = [];

    try {

        if (categories) {
            result = JSON.parse(categories);
        } else if (category) {
            result = [category];
        }

    } catch (error) {

        throw new Error("Format des catégories invalide.");

    }

    if (!Array.isArray(result)) {
        throw new Error("Liste des catégories invalide.");
    }

    result = [
        ...new Set(
            result
                .filter(item => typeof item === "string")
                .map(item => item.trim())
                .filter(Boolean)
        )
    ];

    if (result.length === 0) {
        throw new Error("Au moins une catégorie est obligatoire.");
    }

    return result;
}


async function saveOfferCategories(client, offerId, categories) {

    for (const category of categories) {

        await client.query(
            `
            INSERT INTO offer_categories (
                offer_id,
                category
            )
            VALUES ($1, $2)
            ON CONFLICT (offer_id, category) DO NOTHING
            `,
            [offerId, category]
        );

    }

}


function uploadToCloudinary(file) {

    return new Promise((resolve, reject) => {

        const stream =
            cloudinary.uploader.upload_stream(

                {
                    folder: "amw/offers",
                    resource_type: "image"
                },

                (error, result) => {

                    if (error) {
                        reject(error);
                    } else {
                        resolve(result);
                    }

                }

            );

        Readable
            .from(file.buffer)
            .pipe(stream);

    });

}


async function createOffer(req, res) {

    const client = await pool.connect();

    try {

        const {
    productName,
    category,
    categories,
    description,
    oldPrice,
    discount,
    newPrice,
    wholesalePrice,
    quantity,
    status
} = req.body;

let selectedCategories;

try {
    selectedCategories = parseCategories(categories, category);
} catch (error) {
    return res.status(400).json({
        success: false,
        message: error.message
    });
}

const primaryCategory = selectedCategories[0];


        if (!productName ||
            !description ||
            !newPrice) {

            return res.status(400).json({

                success: false,
                message: "Informations obligatoires manquantes."

            });

        }


        if (!req.files || req.files.length === 0) {

            return res.status(400).json({

                success: false,
                message: "Au moins une photo est obligatoire."

            });

        }


        await client.query("BEGIN");


        /*
         * 1. Créer l'offre
         */

        const offerResult = await client.query(

            `
           INSERT INTO offers (
                reference,
                product_name,
                category,
                description,
                old_price,
                discount,
                new_price,
                wholesale_price,
                quantity,
                status
            )

            VALUES (
                'TEMP',
                $1,
                $2,
                $3,
                $4,
                $5,
                $6,
                $7,
                $8,
                $9
            )

            RETURNING id
            `,

            [
                productName,
                primaryCategory,
                description,
                oldPrice || null,
                discount || null,
                newPrice,
                wholesalePrice || null,
                quantity || 1,
                status || "active"
            ]

        );


        const offerId =
            offerResult.rows[0].id;

        await saveOfferCategories(
            client,
            offerId,
            selectedCategories
        );

        /*
         * 2. Générer Reference
         */

        const reference =
            generateReference(offerId);


        await client.query(

            `
            UPDATE offers

            SET reference = $1

            WHERE id = $2
            `,

            [
                reference,
                offerId
            ]

        );


        /*
         * 3. رفع الصور إلى Cloudinary
         */

        for (
            let i = 0;
            i < req.files.length;
            i++
        ) {

            const file =
                req.files[i];


            const result =
                await uploadToCloudinary(file);


            await client.query(

                `
                INSERT INTO offer_images (
                    offer_id,
                    cloudinary_public_id,
                    image_url,
                    resource_type,
                    is_main,
                    sort_order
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
                    offerId,
                    result.public_id,
                    result.secure_url,
                    result.resource_type,
                    i === 0,
                    i
                ]

            );

        }


        await client.query("COMMIT");


        res.status(201).json({

            success: true,

            message:
                "Offre créée avec succès.",

            offer: {

                id: offerId,

                reference,

                productName,

                category: primaryCategory,
                categories: selectedCategories,

                quantity,

                status:
                    status || "active"

            }

        });

    }

    catch (error) {

        await client.query("ROLLBACK");

        console.error(
            "❌ Create offer error:",
            error
        );

        res.status(500).json({

            success: false,

            message:
                "Erreur lors de la création de l'offre."

        });

    }

    finally {

        client.release();

    }

}

/* =====================================================
   CREATE AI OFFER
   Save Cloudinary AI images without uploading them again
===================================================== */


async function createAIOffer(req, res) {

    const client = await pool.connect();

    try {

        const {
            productName,
            categories,
            description,
            oldPrice,
            discount,
            newPrice,
            wholesalePrice,
            quantity,
            status,
            aiImages
        } = req.body;

        // Lire et vérifier les catégories
        let selectedCategories;

        try {
            selectedCategories = parseCategories(categories);
        } catch (error) {
            return res.status(400).json({
                success: false,
                message: error.message
            });
        }

        // Première catégorie = catégorie principale
        const primaryCategory = selectedCategories[0];

        if (!productName || !primaryCategory || !description || !newPrice || Number(newPrice) <= 0) {
            return res.status(400).json({
                success: false,
                message: "Informations obligatoires manquantes."
            });
        }

        // Lire les images IA
        let parsedAIImages = [];


        try {
            parsedAIImages = aiImages ? JSON.parse(aiImages) : [];
        } catch (_) {
            return res.status(400).json({
                success: false,
                message: "Format des images IA invalide."
            });
        }

        if (!Array.isArray(parsedAIImages)) {
            return res.status(400).json({
                success: false,
                message: "La liste des images IA est invalide."
            });
        }

        const localFiles = Array.isArray(req.files) ? req.files : [];

        if (parsedAIImages.length + localFiles.length === 0) {
            return res.status(400).json({
                success: false,
                message: "Au moins une photo est obligatoire."
            });
        }

        if (parsedAIImages.length + localFiles.length > 8) {
            return res.status(400).json({
                success: false,
                message: "Maximum 8 images autorisées."
            });
        }

        // Vérifier les images générées par notre service Cloudinary
        for (const image of parsedAIImages) {

            if (!image.url || !image.publicId) {
                return res.status(400).json({
                    success: false,
                    message: "Une image IA ne contient pas les informations nécessaires."
                });
            }

            let parsedUrl;

            try {
                parsedUrl = new URL(image.url);
            } catch (_) {
                return res.status(400).json({
                    success: false,
                    message: "URL d'image invalide."
                });
            }

            if (
                parsedUrl.protocol !== "https:" ||
                parsedUrl.hostname !== "res.cloudinary.com" ||
                !image.publicId.startsWith("amw/ai-generated/") ||
                image.publicId.includes("..")
            ) {
                return res.status(400).json({
                    success: false,
                    message: "Image IA non autorisée."
                });
            }
        }

        await client.query("BEGIN");

        // 1. Créer l'offre
        const offerResult = await client.query(
            `
            INSERT INTO offers (
    reference,
    product_name,
    category,
    description,
    old_price,
    discount,
    new_price,
    wholesale_price,
    quantity,
    status
)
VALUES (
    'TEMP',
    $1, $2, $3, $4, $5, $6, $7, $8, $9
)
RETURNING id
            `,
            [
                productName,
                category,
                description,
                oldPrice || null,
                discount || 0,
                newPrice,
                wholesalePrice || null,
                quantity === undefined ? 0 : quantity,
                status || "active"
            ]
        );

        const offerId = offerResult.rows[0].id;

        await saveOfferCategories(
            client,
            offerId,
            selectedCategories
        );

        const reference = generateReference(offerId);

        // 2. Générer la référence
        await client.query(
            `
            UPDATE offers
            SET reference = $1
            WHERE id = $2
            `,
            [reference, offerId]
        );

        // 3. Enregistrer les images IA directement depuis Cloudinary
        let sortOrder = 0;

        for (const image of parsedAIImages) {

            await client.query(
                `
                INSERT INTO offer_images (
                    offer_id,
                    cloudinary_public_id,
                    image_url,
                    resource_type,
                    is_main,
                    sort_order
                )
                VALUES ($1, $2, $3, $4, $5, $6)
                `,
                [
                    offerId,
                    image.publicId,
                    image.url,
                    "image",
                    sortOrder === 0,
                    sortOrder
                ]
            );

            sortOrder++;
        }

        // 4. Envoyer les éventuelles images locales à Cloudinary
        for (const file of localFiles) {

            const result = await uploadToCloudinary(file);

            await client.query(
                `
                INSERT INTO offer_images (
                    offer_id,
                    cloudinary_public_id,
                    image_url,
                    resource_type,
                    is_main,
                    sort_order
                )
                VALUES ($1, $2, $3, $4, $5, $6)
                `,
                [
                    offerId,
                    result.public_id,
                    result.secure_url,
                    result.resource_type,
                    sortOrder === 0,
                    sortOrder
                ]
            );

            sortOrder++;
        }

        await client.query("COMMIT");

        return res.status(201).json({
            success: true,
            message: "Offre créée avec succès.",
            offer: {
                id: offerId,
                reference,
                productName,
                category: primaryCategory,
                categories: selectedCategories,
                quantity,
                status: status || "active"
            }
        });

    } catch (error) {

        try {
            await client.query("ROLLBACK");
        } catch (_) {}

        console.error("Create AI offer error:", error);

        return res.status(500).json({
            success: false,
            message: "Erreur lors de la création de l'offre."
        });

    } finally {
        client.release();
    }
}

async function getOffers(req, res) {
    try {

        // =========================================
        // 1. PAGINATION
        // =========================================

        const parsedPage = parseInt(req.query.page, 10);
        const parsedLimit = parseInt(req.query.limit, 10);

        const page = Number.isInteger(parsedPage) && parsedPage > 0
            ? parsedPage
            : 1;

        // Valeur par défaut : 20 offres
        const requestedLimit =
            Number.isInteger(parsedLimit) && parsedLimit > 0
                ? parsedLimit
                : 20;

        // Maximum autorisé : 100 offres par requête
        const limit = Math.min(requestedLimit, 100);

        const offset = (page - 1) * limit;


        // =========================================
        // 2. FILTRES
        // =========================================

        const search = String(req.query.search || "").trim();

        const category = String(req.query.category || "").trim();

        const sort = String(req.query.sort || "newest");


        // =========================================
        // 3. TRI SÉCURISÉ
        // =========================================

        const allowedSorts = {

            newest:
                "o.created_at DESC, o.id DESC",

            oldest:
                "o.created_at ASC, o.id ASC",

            "price-low":
                "o.new_price ASC, o.id DESC",

            "price-high":
                "o.new_price DESC, o.id DESC",

            discount:
                "o.discount DESC NULLS LAST, o.created_at DESC, o.id DESC"

        };

        const orderBy =
            allowedSorts[sort] || allowedSorts.newest;


        // =========================================
        // 4. CONDITIONS SQL
        // =========================================

        const conditions = [

            "o.status = 'active'",

            "o.quantity > 0"

        ];

        const params = [];


        // Filtre par catégorie
        if (category && category !== "all") {

            params.push(category);

            conditions.push(`
                EXISTS (
                    SELECT 1
                    FROM offer_categories oc
                    WHERE oc.offer_id = o.id
                    AND oc.category = $${params.length}
                )
            `);

        }


        // Recherche
        if (search) {

            params.push(`%${search}%`);

            const index = params.length;

            conditions.push(`
                (
                    o.product_name ILIKE $${index}

                    OR o.reference ILIKE $${index}

                    OR o.description ILIKE $${index}

                    OR EXISTS (
                        SELECT 1
                        FROM offer_categories oc
                        WHERE oc.offer_id = o.id
                        AND oc.category ILIKE $${index}
                    )
                )
            `);

        }


        const whereClause = conditions.join(" AND ");


        // =========================================
        // 5. NOMBRE TOTAL DES RÉSULTATS
        // =========================================

        const countResult = await pool.query(

            `
            SELECT COUNT(*) AS total

            FROM offers o

            WHERE ${whereClause}
            `,

            params

        );

        const total = Number(countResult.rows[0].total);


        // =========================================
        // 6. CHARGER UNIQUEMENT LA PAGE DEMANDÉE
        // =========================================

        const result = await pool.query(

            `
            SELECT

                o.id,
                o.reference,
                o.product_name,
                o.category,
                o.description,
                o.old_price,
                o.discount,
                o.new_price,
                o.wholesale_price,
                o.quantity,
                o.status,
                o.created_at,

                COALESCE(
                    (
                        SELECT json_agg(
                            oc.category ORDER BY oc.category
                        )

                        FROM offer_categories oc

                        WHERE oc.offer_id = o.id
                    ),
                    '[]'::json
                ) AS categories,

                COALESCE(
                    json_agg(

                        json_build_object(

                            'id', oi.id,
                            'image_url', oi.image_url,
                            'is_main', oi.is_main,
                            'sort_order', oi.sort_order

                        )

                        ORDER BY oi.sort_order ASC

                    ) FILTER (WHERE oi.id IS NOT NULL),

                    '[]'::json

                ) AS images

            FROM offers o

            LEFT JOIN offer_images oi
                ON oi.offer_id = o.id

            WHERE ${whereClause}

            GROUP BY o.id

            ORDER BY ${orderBy}

            LIMIT $${params.length + 1}

            OFFSET $${params.length + 2}

            `,

            [
                ...params,
                limit,
                offset
            ]

        );


        // =========================================
        // 7. INFORMATIONS DE PAGINATION
        // =========================================

        const hasMore = offset + result.rows.length < total;


        // =========================================
        // 8. RÉPONSE
        // =========================================

        res.set("Cache-Control", "no-store");

        return res.status(200).json({

            success: true,

            offers: result.rows,

            pagination: {

                page,

                limit,

                total,

                hasMore,

                nextPage: hasMore ? page + 1 : null

            }

        });


    } catch (error) {

        console.error(
            "Get offers error:",
            error
        );

        return res.status(500).json({

            success: false,

            message:
                "Erreur lors du chargement des offres."

        });

    }
}

async function getOfferById(req, res) {

    try {

        const { id } = req.params;

        const result = await pool.query(
            `
            SELECT
                o.id,
                o.reference,
                o.product_name,
                o.category,
                o.description,
                o.old_price,
                o.discount,
                o.new_price,
                o.wholesale_price,
                o.quantity,
                o.status,
                o.created_at,

                COALESCE(
                    (
                        SELECT json_agg(oc.category ORDER BY oc.category)
                        FROM offer_categories oc
                        WHERE oc.offer_id = o.id
                    ),
                    '[]'::json
                ) AS categories,

                COALESCE(
                    json_agg(
                        json_build_object(
                            'id', oi.id,
                            'image_url', oi.image_url,
                            'is_main', oi.is_main,
                            'sort_order', oi.sort_order
                        )
                        ORDER BY oi.sort_order ASC
                    )
                    FILTER (WHERE oi.id IS NOT NULL),
                    '[]'
                ) AS images

            FROM offers o

            LEFT JOIN offer_images oi
                ON oi.offer_id = o.id

            WHERE o.id = $1
              AND o.status = 'active'
              AND o.quantity > 0

            GROUP BY o.id
            `,
            [id]
        );


        if (result.rows.length === 0) {

            return res.status(404).json({

                success: false,
                message: "Offre introuvable."

            });

        }


        res.json({

            success: true,
            offer: result.rows[0]

        });

    }

    catch (error) {

        console.error(
            "❌ Get offer error:",
            error
        );

        res.status(500).json({

            success: false,
            message:
                "Erreur PostgreSQL."

        });

    }

}

async function getCategories(req, res) {

    try {

        const result = await pool.query(`
            SELECT DISTINCT category
            FROM offer_categories
            WHERE category IS NOT NULL
              AND TRIM(category) <> ''
            ORDER BY category ASC
        `);

        const categories = result.rows.map(
            row => row.category
        );

        return res.json({
            success: true,
            categories
        });

    } catch (error) {

        console.error("Get categories error:", error);

        return res.status(500).json({
            success: false,
            message: "Erreur lors du chargement des catégories."
        });

    }

}



/* =====================================================
   UPDATE OFFER
===================================================== */

async function updateOffer(req, res) {
    const client = await pool.connect();
    const uploadedImages = [];

    try {
        const { id } = req.params;

        const {
    product_name,
    category,
    categories,
    description,
    old_price,
    discount,
    new_price,
    wholesale_price,
    quantity,
    status
} = req.body;

let selectedCategories;

try {
    selectedCategories = parseCategories(categories, category);
} catch (error) {
    return res.status(400).json({
        success: false,
        message: error.message
    });
}

const primaryCategory = selectedCategories[0];

        if (
            !product_name?.trim() ||
            !primaryCategory ||
            new_price === undefined ||
            !Number.isFinite(Number(new_price)) ||
            Number(new_price) <= 0
        ) {
            return res.status(400).json({
                success: false,
                message: "Le nom, la catégorie et un prix valide sont obligatoires."
            });
        }

        const files = req.files || [];

        await client.query("BEGIN");

        const existing = await client.query(
            `
            SELECT id
            FROM offers
            WHERE id = $1
            FOR UPDATE
            `,
            [id]
        );

        if (!existing.rows.length) {
            await client.query("ROLLBACK");

            return res.status(404).json({
                success: false,
                message: "Offre introuvable."
            });
        }

        const imageCount = await client.query(
            `
            SELECT COUNT(*)::int AS total
            FROM offer_images
            WHERE offer_id = $1
            `,
            [id]
        );

        if (imageCount.rows[0].total + files.length > 8) {
            await client.query("ROLLBACK");

            return res.status(400).json({
                success: false,
                message: "Maximum 8 images autorisées."
            });
        }

        await client.query(
            `
            UPDATE offers
            SET
                product_name = $1,
                category = $2,
                description = $3,
                old_price = $4,
                discount = $5,
                new_price = $6,
                wholesale_price = $7,
                quantity = $8,
                status = $9
            WHERE id = $10
            `,
            [
                product_name.trim(),
                primaryCategory,
                description || "",
                old_price || null,
                discount || 0,
                new_price,
                wholesale_price || null,
                quantity || 0,
                status || "active",
                id
            ]
        );

        await client.query(
    `
    DELETE FROM offer_categories
    WHERE offer_id = $1
    `,
    [id]
);

await saveOfferCategories(
    client,
    id,
    selectedCategories
);

        // رفع الصور الجديدة وحفظها
        let nextOrder = imageCount.rows[0].total;

        for (const file of files) {
            const result = await uploadToCloudinary(file);

            uploadedImages.push(result.public_id);

            await client.query(
                `
                INSERT INTO offer_images (
                    offer_id,
                    cloudinary_public_id,
                    image_url,
                    resource_type,
                    is_main,
                    sort_order
                )
                VALUES ($1, $2, $3, $4, $5, $6)
                `,
                [
                    id,
                    result.public_id,
                    result.secure_url,
                    result.resource_type || "image",
                    nextOrder === 0,
                    nextOrder
                ]
            );

            nextOrder++;
        }

        await client.query("COMMIT");

        return res.json({
            success: true,
            message: "Offre modifiée avec succès."
        });

    } catch (error) {
        try {
            await client.query("ROLLBACK");
        } catch (_) {}

        // تنظيف الصور التي رُفعت إذا فشلت عملية الحفظ
        for (const publicId of uploadedImages) {
            try {
                await cloudinary.uploader.destroy(publicId, {
                    resource_type: "image"
                });
            } catch (_) {}
        }

        console.error("UPDATE OFFER ERROR:", error);

        return res.status(500).json({
            success: false,
            message: "Erreur lors de la modification de l'offre."
        });

    } finally {
        client.release();
    }
}

/* =====================================================
   DELETE OFFER + CLOUDINARY IMAGES
===================================================== */

async function deleteOffer(req, res) {

    const client = await pool.connect();

    try {

        const { id } = req.params;
        const { password } = req.body;

        if (!password) {
            return res.status(400).json({
                success: false,
                message: "Mot de passe administrateur requis."
            });
        }

        // 1. Vérifier l'administrateur
        const adminResult = await client.query(
            `
            SELECT id, password_hash
            FROM admin_users
            WHERE id = $1
            LIMIT 1
            `,
            [req.admin.id]
        );

        if (!adminResult.rows.length) {
            return res.status(401).json({
                success: false,
                message: "Administrateur introuvable."
            });
        }

        const admin = adminResult.rows[0];

        const passwordValid = await bcrypt.compare(
            password,
            admin.password_hash
        );

        if (!passwordValid) {
            return res.status(401).json({
                success: false,
                message: "Mot de passe administrateur incorrect."
            });
        }

        // 2. Démarrer la transaction
        await client.query("BEGIN");

        // Vérifier et verrouiller l'offre
        const offerResult = await client.query(
            `
            SELECT id
            FROM offers
            WHERE id = $1
            FOR UPDATE
            `,
            [id]
        );

        if (!offerResult.rows.length) {

            await client.query("ROLLBACK");

            return res.status(404).json({
                success: false,
                message: "Offre introuvable."
            });
        }

        // 3. Récupérer les références Cloudinary
        const imagesResult = await client.query(
            `
            SELECT
                cloudinary_public_id,
                resource_type
            FROM offer_images
            WHERE offer_id = $1
            `,
            [id]
        );

        const images = imagesResult.rows.filter(
            image => image.cloudinary_public_id
        );

        // 4. Supprimer les images de PostgreSQL
        await client.query(
            `
            DELETE FROM offer_images
            WHERE offer_id = $1
            `,
            [id]
        );

        // 5. Supprimer l'offre
        await client.query(
            `
            DELETE FROM offers
            WHERE id = $1
            `,
            [id]
        );

        // 6. Valider la suppression PostgreSQL
        await client.query("COMMIT");

        // 7. Supprimer les fichiers de Cloudinary
        const cleanupResults = await Promise.allSettled(

            images.map(image =>

                cloudinary.uploader.destroy(
                    image.cloudinary_public_id,
                    {
                        resource_type: image.resource_type || "image",
                        invalidate: true
                    }
                )

            )

        );

        const failedDeletions = [];

        cleanupResults.forEach((result, index) => {

            if (result.status === "rejected") {

                failedDeletions.push({
                    public_id: images[index].cloudinary_public_id,
                    error: result.reason?.message || "Cloudinary deletion failed"
                });

                console.error(
                    "Cloudinary deletion error:",
                    images[index].cloudinary_public_id,
                    result.reason
                );

            }

        });

        // 8. Réponse
        return res.json({
            success: true,
            message: "Offre supprimée avec succès.",
            cloudinary: {
                attempted: images.length,
                deleted: images.length - failedDeletions.length,
                failed: failedDeletions.length
            }
        });

    }

    catch (error) {

        try {
            await client.query("ROLLBACK");
        } catch (_) {}

        console.error(
            "DELETE OFFER ERROR:",
            error
        );

        return res.status(500).json({
            success: false,
            message: "Erreur lors de la suppression de l'offre."
        });

    }

    finally {

        client.release();

    }

}



/* =====================================================
   DELETE SINGLE OFFER IMAGE
   ADMIN ONLY
===================================================== */

async function deleteOfferImage(req, res) {

    const client = await pool.connect();

    try {

        const { id, imageId } = req.params;

        await client.query("BEGIN");

        // 1. Vérifier l'image et verrouiller l'offre
        const imageResult = await client.query(
            `
            SELECT
                oi.id,
                oi.cloudinary_public_id,
                oi.resource_type,
                oi.is_main
            FROM offer_images oi
            INNER JOIN offers o
                ON o.id = oi.offer_id
            WHERE oi.id = $1
              AND oi.offer_id = $2
            FOR UPDATE OF o
            `,
            [imageId, id]
        );

        if (imageResult.rows.length === 0) {

            await client.query("ROLLBACK");

            return res.status(404).json({
                success: false,
                message: "Image introuvable."
            });

        }

        const image = imageResult.rows[0];

        // 2. Vérifier qu'il reste au moins une image
        const countResult = await client.query(
            `
            SELECT COUNT(*)::int AS total
            FROM offer_images
            WHERE offer_id = $1
            `,
            [id]
        );

        if (countResult.rows[0].total <= 1) {

            await client.query("ROLLBACK");

            return res.status(400).json({
                success: false,
                message: "Une offre doit conserver au moins une image."
            });

        }

        // 3. Supprimer l'image de PostgreSQL
        await client.query(
            `
            DELETE FROM offer_images
            WHERE id = $1
              AND offer_id = $2
            `,
            [imageId, id]
        );

        // 4. Si l'image supprimée était principale,
        // choisir une autre image comme principale
        if (image.is_main) {

            await client.query(
                `
                UPDATE offer_images
                SET is_main = TRUE
                WHERE id = (
                    SELECT id
                    FROM offer_images
                    WHERE offer_id = $1
                    ORDER BY sort_order ASC, id ASC
                    LIMIT 1
                )
                `,
                [id]
            );

        }

        await client.query("COMMIT");

        // 5. Supprimer l'image de Cloudinary après COMMIT
        let cloudinaryDeleted = true;

        if (image.cloudinary_public_id) {

            try {

                const result = await cloudinary.uploader.destroy(
                    image.cloudinary_public_id,
                    {
                        resource_type: image.resource_type || "image",
                        invalidate: true
                    }
                );

                if (result.result !== "ok" &&
                    result.result !== "not found") {

                    cloudinaryDeleted = false;

                }

            } catch (cloudinaryError) {

                cloudinaryDeleted = false;

                console.error(
                    "Cloudinary image deletion error:",
                    cloudinaryError
                );

            }

        }

        return res.json({
            success: true,
            message: "Image supprimée avec succès.",
            cloudinaryDeleted
        });

    } catch (error) {

        try {
            await client.query("ROLLBACK");
        } catch (_) {}

        console.error(
            "DELETE OFFER IMAGE ERROR:",
            error
        );

        return res.status(500).json({
            success: false,
            message: "Erreur lors de la suppression de l'image."
        });

    } finally {

        client.release();

    }

}

/* =====================================================
   GET OFFERS STATISTICS — ADMIN
   DIRECTLY FROM POSTGRESQL DATABASE
===================================================== */

async function getOffersCount(req, res) {

    try {

        const result = await pool.query(`

            SELECT

                /* جميع العروض */
                COUNT(*) AS total,

                /* العروض النشطة التي لديها مخزون */
                COUNT(*) FILTER (
                    WHERE status = 'active'
                    AND quantity > 0
                ) AS active_offers,

                /* مجموع المخزون المتاح */
                COALESCE(
                    SUM(quantity) FILTER (
                        WHERE status = 'active'
                        AND quantity > 0
                    ),
                    0
                ) AS total_stock

            FROM offers

        `);

        return res.status(200).json({

            success: true,

            total: Number(result.rows[0].total),

            activeOffers: Number(result.rows[0].active_offers),

            totalStock: Number(result.rows[0].total_stock)

        });

    } catch (error) {

        console.error(
            "Get offers statistics error:",
            error
        );

        return res.status(500).json({

            success: false,

            message: "Erreur lors du chargement des statistiques."

        });

    }

}


/* =========================================================
   GET ALL OFFER CATEGORIES
========================================================= */

async function getOfferCategories(req, res) {

    try {

        const result = await pool.query(`
            SELECT DISTINCT category
            FROM (
                SELECT TRIM(category) AS category
                FROM offers
                WHERE category IS NOT NULL
                AND TRIM(category) <> ''

                UNION

                SELECT TRIM(category) AS category
                FROM offer_categories
                WHERE category IS NOT NULL
                AND TRIM(category) <> ''
            ) AS all_categories
            ORDER BY category ASC
        `);

        return res.status(200).json({
            success: true,
            categories: result.rows.map(row => row.category)
        });

    } catch (error) {

        console.error("GET OFFER CATEGORIES ERROR:", error);

        return res.status(500).json({
            success: false,
            message: "Impossible de charger les catégories."
        });

    }
}



module.exports = {
    createOffer,
    createAIOffer,
    getOffers,
    getOfferById,
    getCategories,
    updateOffer,
    deleteOffer,
    deleteOfferImage,
    getOffersCount,
    getOfferCategories
};