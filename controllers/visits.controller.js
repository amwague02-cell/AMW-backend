const pool = require("../config/db");

exports.recordVisit = async (req, res) => {

    try {

        const { visitorId, page } = req.body;

        // التحقق من UUID
        const uuidRegex =
            /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

        if (!visitorId || !uuidRegex.test(visitorId)) {

            return res.status(400).json({
                success: false,
                message: "Identifiant visiteur invalide."
            });

        }

        await pool.query(
            `
            INSERT INTO site_visits (
                visitor_id,
                page_path
            )
            VALUES ($1, $2)
            `,
            [
                visitorId,
                typeof page === "string"
                    ? page.slice(0, 500)
                    : null
            ]
        );

        res.status(201).json({
            success: true
        });

    } catch (error) {

        console.error(
            "RECORD VISIT ERROR:",
            error
        );

        res.status(500).json({
            success: false
        });

    }

};