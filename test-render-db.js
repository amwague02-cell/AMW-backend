require("dotenv").config();

const pool = require("./config/db");

async function test() {
    try {
        const result = await pool.query(`
            SELECT
                current_database() AS database,
                current_user AS username,
                NOW() AS server_time
        `);

        console.table(result.rows);

        console.log("Connexion Render réussie.");
    } catch (error) {
        console.error("Erreur:", error.message);
    } finally {
        await pool.end();
    }
}

test();
