"use strict";

const pool = require("../../config/db");
const cloudinary = require("../../services/cloudinary.service");


/* =========================================================
   CLOUDINARY UPLOAD
========================================================= */

async function uploadToCloudinary(file) {

    return new Promise((resolve, reject) => {

        const stream = cloudinary.uploader.upload_stream(
            {
                folder: "amw/site-ads",
                resource_type: "image"
            },

            (error, result) => {

                if (error) {
                    return reject(error);
                }

                resolve(result);
            }
        );

        stream.end(file.buffer);
    });
}


/* =========================================================
   GET ALL ADS — ADMIN
========================================================= */
exports.getAllAds = async (req, res) => {

    try {

        const result = await pool.query(`
            SELECT
                sa.id,
                sa.title,
                sa.product_id,
                o.product_name,
                sa.image_url,
                sa.link_url,
                sa.width,
                sa.height,
                sa.display_order,
                sa.is_active,
                sa.starts_at,
                sa.ends_at,
                sa.cloudinary_public_id,
                sa.created_at,
                sa.updated_at
            FROM site_ads sa
            LEFT JOIN offers o
                ON o.id = sa.product_id
            ORDER BY sa.display_order ASC, sa.created_at DESC
        `);

        res.json(result.rows);

    } catch (error) {

        console.error("GET SITE ADS ERROR:", error);

        res.status(500).json({
            message: "Erreur serveur."
        });
    }
};

/* =========================================================
   GET ACTIVE ADS — PUBLIC
========================================================= */

exports.getActiveAds = async (req, res) => {

    try {

        const result = await pool.query(`
            SELECT
                id,
                title,
                product_id,
                image_url,
                link_url,
                width,
                height,
                display_order
            FROM site_ads
            WHERE
                is_active = TRUE
                AND (
                    starts_at IS NULL
                    OR starts_at <= NOW()
                )
                AND (
                    ends_at IS NULL
                    OR ends_at >= NOW()
                )
            ORDER BY display_order ASC, created_at DESC
        `);

        res.json(result.rows);

    } catch (error) {

        console.error("GET ACTIVE SITE ADS ERROR:", error);

        res.status(500).json({
            message: "Erreur serveur."
        });
    }
};


/* =========================================================
   CREATE
========================================================= */

exports.createAd = async (req, res) => {

    try {

        const {
            title,
            link_url,
            product_id,
            width,
            height,
            display_order,
            is_active,
            starts_at,
            ends_at
        } = req.body;


        if (!title || !title.trim()) {

            return res.status(400).json({
                message: "Le titre est obligatoire."
            });
        }


        if (!req.file) {

            return res.status(400).json({
                message: "L'image est obligatoire."
            });
        }

        const selectedProductId =
            product_id ? Number(product_id) : null;

        /* VALIDATE PRODUCT ID */

        if (
            selectedProductId !== null &&
            (!Number.isInteger(selectedProductId) ||
            selectedProductId <= 0)
        ) {
            return res.status(400).json({
                message: "Produit invalide."
            });
        }

        /* CHECK PRODUCT EXISTS */

        if (selectedProductId !== null) {

            const productCheck = await pool.query(
                `SELECT id FROM offers WHERE id = $1`,
                [selectedProductId]
            );

            if (!productCheck.rows.length) {
                return res.status(404).json({
                    message: "Produit introuvable."
                });
            }
        }


        const uploadResult =
            await uploadToCloudinary(req.file);


        const result = await pool.query(
            `
            INSERT INTO site_ads (
                title,
                product_id,
                image_url,
                link_url,
                width,
                height,
                display_order,
                is_active,
                starts_at,
                ends_at,
                cloudinary_public_id
            )
            VALUES (
                $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11
            )
            RETURNING *
            `,
            [
                title.trim(),
                selectedProductId,
                uploadResult.secure_url,
                link_url || null,
                Number(width) || 170,
                Number(height) || 108,
                Number(display_order) || 0,
                is_active !== "false",
                starts_at !== undefined
                    ? (starts_at || null)
                    : oldAd.starts_at,

                ends_at !== undefined
                    ? (ends_at || null)
                    : oldAd.ends_at,
                uploadResult.public_id
            ]
        );


        res.status(201).json(result.rows[0]);

    } catch (error) {

        console.error("CREATE SITE AD ERROR:", error);

        res.status(500).json({
            message: "Erreur lors de la création."
        });
    }
};


/* =========================================================
   UPDATE
========================================================= */

exports.updateAd = async (req, res) => {

    try {

        const { id } = req.params;

        const {
            title,
            link_url,
            product_id,
            width,
            height,
            display_order,
            is_active,
            starts_at,
            ends_at
        } = req.body;


        const oldResult = await pool.query(
            `
            SELECT *
            FROM site_ads
            WHERE id = $1
            `,
            [id]
        );


        if (!oldResult.rows.length) {

            return res.status(404).json({
                message: "Publicité introuvable."
            });
        }

        const oldAd = oldResult.rows[0];

        const selectedProductId =
            product_id !== undefined
                ? (product_id ? Number(product_id) : null)
                : oldAd.product_id;

        if (
            selectedProductId !== null &&
            (!Number.isInteger(selectedProductId) ||
            selectedProductId <= 0)
        ) {
            return res.status(400).json({
                message: "Produit invalide."
            });
        }

        /* CHECK PRODUCT EXISTS */

        if (selectedProductId !== null) {

            const productCheck = await pool.query(
                `SELECT id FROM offers WHERE id = $1`,
                [selectedProductId]
            );

            if (!productCheck.rows.length) {
                return res.status(404).json({
                    message: "Produit introuvable."
                });
            }
        }

        let imageUrl = oldAd.image_url;
        let publicId = oldAd.cloudinary_public_id;


        /* ---------- NEW IMAGE ---------- */

        if (req.file) {

            const uploadResult =
                await uploadToCloudinary(req.file);

            imageUrl = uploadResult.secure_url;
            publicId = uploadResult.public_id;


            /* Delete old image */

            if (oldAd.cloudinary_public_id) {

                try {

                    await cloudinary.uploader.destroy(
                        oldAd.cloudinary_public_id
                    );

                } catch (cloudError) {

                    console.warn(
                        "Cloudinary old image deletion:",
                        cloudError.message
                    );
                }
            }
        }


        const result = await pool.query(
            `
            UPDATE site_ads
            SET
                title = $1,
                product_id = $2,
                image_url = $3,
                link_url = $4,
                width = $5,
                height = $6,
                display_order = $7,
                is_active = $8,
                starts_at = $9,
                ends_at = $10,
                cloudinary_public_id = $11,
                updated_at = NOW()
            WHERE id = $12
            RETURNING *
            `,
            [
                title?.trim() || oldAd.title,
                selectedProductId,
                imageUrl,
                link_url !== undefined
                    ? (link_url || null)
                    : oldAd.link_url,
                Number(width) || oldAd.width,
                Number(height) || oldAd.height,
                Number(display_order) || oldAd.display_order,
                is_active !== undefined
                    ? is_active === "true" || is_active === true
                    : oldAd.is_active,
                starts_at !== undefined
                    ? (starts_at || null)
                    : oldAd.starts_at,

                ends_at !== undefined
                    ? (ends_at || null)
                    : oldAd.ends_at,
                publicId,
                id
            ]
        );


        res.json(result.rows[0]);

    } catch (error) {

        console.error("UPDATE SITE AD ERROR:", error);

        res.status(500).json({
            message: "Erreur lors de la modification."
        });
    }
};


/* =========================================================
   DELETE
========================================================= */

exports.deleteAd = async (req, res) => {

    try {

        const { id } = req.params;


        const result = await pool.query(
            `
            DELETE FROM site_ads
            WHERE id = $1
            RETURNING *
            `,
            [id]
        );


        if (!result.rows.length) {

            return res.status(404).json({
                message: "Publicité introuvable."
            });
        }


        const ad = result.rows[0];


        if (ad.cloudinary_public_id) {

            try {

                await cloudinary.uploader.destroy(
                    ad.cloudinary_public_id
                );

            } catch (cloudError) {

                console.warn(
                    "Cloudinary deletion:",
                    cloudError.message
                );
            }
        }


        res.json({
            message: "Publicité supprimée.",
            id
        });

    } catch (error) {

        console.error("DELETE SITE AD ERROR:", error);

        res.status(500).json({
            message: "Erreur lors de la suppression."
        });
    }
};