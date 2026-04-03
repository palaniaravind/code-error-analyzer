const express = require("express");
const mysql = require("mysql2");
const bcrypt = require("bcrypt");
const bodyParser = require("body-parser");
const session = require("express-session");
const cors = require("cors");
const Groq = require("groq-sdk");

const app = express();

// ─────────────────────────────────────────────
// GROQ AI SETUP
// Get free API key from: console.groq.com
// No credit card needed, very high limits
// ─────────────────────────────────────────────
const groq = new Groq({
    apiKey: process.env.GROQ_API_KEY
});
// ─────────────────────────────────────────────
// MIDDLEWARE
// ─────────────────────────────────────────────
app.use(cors({
    origin: "http://localhost:3000",
    credentials: true
}));
app.use(bodyParser.urlencoded({ extended: true }));
app.use(bodyParser.json());
app.use(express.static(__dirname));

app.use(session({
    secret: "geethika_arruri",
    resave: false,
    saveUninitialized: false,
    cookie: {
        httpOnly: true,
        secure: false,
        sameSite: "lax"
    }
}));


// ─────────────────────────────────────────────
// DATABASE CONNECTION
// ─────────────────────────────────────────────
const db = mysql.createConnection({
    host: process.env.DB_HOST,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
    port: process.env.DB_PORT || 3306
});

db.connect((err) => {
    if (err) {
        console.error("❌ Database connection failed:", err.message);
        process.exit(1);
    } else {
        console.log("✅ Connected to MySQL");
    }
});


// ─────────────────────────────────────────────
// SESSION GUARD MIDDLEWARE
// ─────────────────────────────────────────────
function requireLogin(req, res, next) {
    if (!req.session || !req.session.user) {
        const wantsJson =
            req.headers["accept"] && req.headers["accept"].includes("application/json");
        if (wantsJson) {
            return res.status(401).json({ message: "Not logged in" });
        }
        return res.redirect("/login.html");
    }
    next();
}


// ─────────────────────────────────────────────
// BUILD DEEP ANALYSIS PROMPT
// This is the core — tells AI exactly what to find
// ─────────────────────────────────────────────
function buildPrompt(language, code) {
    const langGuides = {
        PYTHON: `
PYTHON-SPECIFIC CHECKS:
- Missing colons after if/elif/else/for/while/def/class/try/except/finally/with
- Wrong indentation (spaces vs tabs, inconsistent indent levels)
- Using = instead of == in conditions
- Missing parentheses in print() — Python 3 vs Python 2 style
- Undefined variables or functions
- Wrong data type operations (e.g., adding string + integer)
- Missing return statement in functions
- Infinite loops (while True without break)
- Wrong list/dict/set syntax
- Import errors or missing modules
- f-string syntax errors
- Incorrect range() usage
- Division by zero possibilities
- Index out of range possibilities
- Wrong exception handling syntax
- Mutable default arguments in functions
- Comparing with None using == instead of 'is'
- Missing self in class methods
- __init__ not defined in class
`,
        JAVA: `
JAVA-SPECIFIC CHECKS:
- Missing semicolons at end of statements
- Missing curly braces {} for if/else/for/while blocks
- Wrong access modifiers (public/private/protected)
- Missing return type or wrong return type in methods
- Missing return statement in non-void methods
- Unmatched parentheses, brackets, or braces
- Wrong main method signature (must be public static void main(String[] args))
- NullPointerException possibilities
- Array index out of bounds possibilities
- Type mismatch errors
- Unchecked exceptions not handled
- Class name must match filename
- Missing import statements
- Wrong constructor definition
- Static method accessing non-static members
- Integer overflow possibilities
- String comparison using == instead of .equals()
- Missing break in switch cases
- Unreachable code after return
- Variable declared but never used
- Wrong casting
`,
        JAVASCRIPT: `
JAVASCRIPT-SPECIFIC CHECKS:
- Unmatched curly braces {}, parentheses (), square brackets []
- Missing semicolons (where required)
- Using var instead of let/const (scope issues)
- == vs === comparison issues
- Undefined variables or functions
- Async/await without proper error handling (missing try/catch)
- Callback hell or promise misuse
- Missing return in arrow functions
- Wrong use of 'this' keyword
- Accessing properties of undefined/null
- Infinite loops
- Missing comma between object properties or array elements
- Incorrect JSON syntax
- Wrong event listener syntax
- Missing closing quotes in strings
- Template literal syntax errors
- Destructuring errors
- Spread operator misuse
- Import/export syntax errors
- setTimeout/setInterval misuse
- Memory leaks (event listeners not removed)
- Wrong regex syntax
`,
        C: `
C/C++-SPECIFIC CHECKS:
- Missing semicolons
- Unmatched curly braces {}, parentheses ()
- Missing #include statements
- Wrong main() return type (should be int)
- Missing return 0 in main()
- Pointer errors (dereferencing null/uninitialized pointers)
- Buffer overflow possibilities (strcpy, gets, scanf %s without limit)
- Memory leaks (malloc without free)
- Wrong format specifiers in printf/scanf (%d for float etc.)
- Array out of bounds access
- Using uninitialized variables
- Integer overflow possibilities
- Wrong header files included
- Missing & in scanf for non-pointer variables
- Void function with return value
- Implicit function declaration
- Type mismatch in assignments
- Wrong struct/union syntax
- Dangling pointer usage
- Double free errors
- Stack overflow from infinite recursion
`,
        HTML: `
HTML-SPECIFIC CHECKS:
- Unclosed tags (missing </tag>)
- Wrong nesting of tags (e.g., <b><i>text</b></i>)
- Missing required attributes (img without alt, a without href)
- Deprecated HTML tags (font, center, marquee, blink)
- Missing DOCTYPE declaration
- Missing <html>, <head>, or <body> tags
- Missing <title> in <head>
- Wrong attribute syntax (missing quotes around values)
- Duplicate id attributes
- Invalid characters in id or class names
- Self-closing tags used incorrectly
- Missing meta charset declaration
- Script tag placement issues (should be before </body>)
- Inline styles that should be in CSS
- Broken internal links (#id references to non-existent ids)
- Form without action or method attribute
- Input without type attribute
- Image without width/height causing layout shift
- Missing label for form inputs
- Wrong table structure (td outside tr, tr outside table)
`,
        JAVASCRIPT: `
JAVASCRIPT-SPECIFIC CHECKS:
- Unmatched curly braces, parentheses, square brackets
- Missing semicolons
- Undefined variables
- Wrong comparison operators (== vs ===)
- Missing async/await error handling
- Wrong 'this' context
- Missing commas in objects/arrays
- Template literal errors
- Wrong arrow function syntax
`
    };

    const langGuide = langGuides[language] || `Check for all common syntax, logic, and runtime errors in ${language} code.`;

    return `You are an expert ${language} code reviewer and debugger with 20 years of experience.

Your task is to perform a COMPREHENSIVE and DEEP analysis of the following ${language} code.

${langGuide}

GENERAL CHECKS FOR ALL LANGUAGES:
- Logic errors (wrong conditions, off-by-one errors, wrong operators)
- Dead code (code that can never be reached)
- Performance issues (inefficient algorithms, unnecessary loops)
- Security vulnerabilities (SQL injection, XSS, hardcoded passwords)
- Best practice violations
- Code style issues
- Naming convention violations
- Missing error handling
- Edge cases not handled (empty input, null values, negative numbers)

CODE TO ANALYZE:
\`\`\`${language.toLowerCase()}
${code}
\`\`\`

INSTRUCTIONS:
1. Find ALL errors — both MAJOR (will cause crashes/wrong output) and MINOR (bad practice, style issues)
2. For each error, mention the LINE NUMBER if possible
3. Categorize errors as MAJOR or MINOR
4. Give very specific fix suggestions with corrected code snippets where helpful
5. If the code is completely correct, say so with a brief explanation of what it does

RESPOND ONLY with this exact JSON format (no markdown, no extra text outside JSON):
{
  "errors_found": true,
  "error_count": 3,
  "severity": "HIGH",
  "result": "Detailed description of ALL errors found. List each error on a new line with its line number and category (MAJOR/MINOR). Example: Line 3 [MAJOR]: Missing semicolon after variable declaration. Line 7 [MINOR]: Variable name 'x' is not descriptive.",
  "suggestion": "Specific fix for each error with corrected code snippets where relevant. Example: Line 3: Change 'int x = 5' to 'int x = 5;'. Line 7: Rename 'x' to 'counter' for clarity.",
  "corrected_code": "The complete corrected version of the code with all fixes applied"
}

If NO errors found:
{
  "errors_found": false,
  "error_count": 0,
  "severity": "NONE",
  "result": "No errors found. Brief description of what the code does correctly.",
  "suggestion": "Your code looks good! Optional improvement suggestions if any.",
  "corrected_code": ""
}`;
}


// ─────────────────────────────────────────────
// REGISTER
// ─────────────────────────────────────────────
app.post("/register", async (req, res) => {
    const { username, regemail, regpassword } = req.body;

    if (!username || !regemail || !regpassword) {
        return res.status(400).json({ message: "Username, email and password are required." });
    }
    if (regpassword.length < 6) {
        return res.status(400).json({ message: "Password must be at least 6 characters." });
    }

    try {
        const hashedPassword = await bcrypt.hash(regpassword, 10);
        db.query(
            "INSERT INTO users (username, email, password) VALUES (?, ?, ?)",
            [username, regemail, hashedPassword],
            (err) => {
                if (err) {
                    if (err.code === "ER_DUP_ENTRY") {
                        return res.status(400).json({ message: "Email already exists." });
                    }
                    console.error("Register DB error:", err.message);
                    return res.status(500).json({ message: "Registration failed. Please try again." });
                }
                return res.status(201).json({ message: "Registration successful." });
            }
        );
    } catch (err) {
        console.error("Register error:", err.message);
        return res.status(500).json({ message: "Server error during registration." });
    }
});


// ─────────────────────────────────────────────
// LOGIN
// ─────────────────────────────────────────────
app.post("/login", (req, res) => {
    const { email, pass } = req.body;

    if (!email || !pass) {
        return res.status(400).json({ message: "Email and password are required." });
    }

    db.query(
        "SELECT * FROM users WHERE email = ?",
        [email],
        async (err, results) => {
            if (err) {
                console.error("Login DB error:", err.message);
                return res.status(500).json({ message: "Server error during login." });
            }
            if (results.length === 0) {
                return res.status(401).json({ message: "User not found." });
            }

            try {
                const valid = await bcrypt.compare(pass, results[0].password);
                if (!valid) {
                    return res.status(401).json({ message: "Wrong password." });
                }

                req.session.user = {
                    email: results[0].email,
                    username: results[0].username
                };

                req.session.save((saveErr) => {
                    if (saveErr) {
                        console.error("Session save error:", saveErr);
                        return res.status(500).json({ message: "Session error." });
                    }
                    return res.status(200).json({ message: "Login successful" });
                });

            } catch (compareErr) {
                console.error("Bcrypt error:", compareErr.message);
                return res.status(500).json({ message: "Server error during authentication." });
            }
        }
    );
});


// ─────────────────────────────────────────────
// ME — Check session
// ─────────────────────────────────────────────
app.get("/me", (req, res) => {
    if (!req.session || !req.session.user) {
        return res.status(401).json({ message: "Not logged in" });
    }
    return res.status(200).json({
        email: req.session.user.email,
        username: req.session.user.username
    });
});


// ─────────────────────────────────────────────
// ANALYZE — Deep AI Analysis with Groq
// ─────────────────────────────────────────────
app.post("/analyze", requireLogin, async (req, res) => {
    const { language, code } = req.body;

    if (!language || language.trim() === "") {
        return res.status(400).json({ message: "Language is required." });
    }
    if (!code || code.trim() === "") {
        return res.status(400).json({ message: "Code is required." });
    }

    const lang = language.trim().toUpperCase();
    const trimmedCode = code.trim();

    console.log(`\n🔍 Analyzing ${lang} code (${trimmedCode.split('\n').length} lines)...`);

    try {
        // Build deep analysis prompt
        const prompt = buildPrompt(lang, trimmedCode);

        // Call Groq API — llama-3.3-70b is excellent for code analysis
        const response = await groq.chat.completions.create({
            model: "llama-3.3-70b-versatile",
            messages: [
                {
                    role: "system",
                    content: "You are an expert code analyzer. Always respond with valid JSON only. Never include markdown formatting or text outside the JSON object."
                },
                {
                    role: "user",
                    content: prompt
                }
            ],
            temperature: 0.1,      // Low temperature for consistent, accurate analysis
            max_tokens: 2000,
            response_format: { type: "json_object" }  // Force JSON response
        });

        const rawText = response.choices[0].message.content;
        console.log("✅ Groq response received");
        console.log("Raw response:", rawText.substring(0, 200) + "...");

        // Parse JSON response
        let parsed;
        try {
            parsed = JSON.parse(rawText);
        } catch (parseErr) {
            console.error("JSON parse failed:", parseErr.message);
            // Try to clean and parse
            const cleaned = rawText.replace(/```json|```/g, "").trim();
            parsed = JSON.parse(cleaned);
        }

        // Build detailed result message
        const resultMessage = parsed.errors_found
            ? `Found ${parsed.error_count} error(s) [Severity: ${parsed.severity}]\n\n${parsed.result}`
            : parsed.result;

        const suggestionMessage = parsed.suggestion || "No suggestions.";
        const correctedCode = parsed.corrected_code || "";

        // Save to history
        db.query(
            "INSERT INTO history (user_email, language, code, result) VALUES (?, ?, ?, ?)",
            [req.session.user.email, lang, trimmedCode, resultMessage],
            (err) => {
                if (err) console.error("History insert error:", err.message);
            }
        );

        console.log(`✅ Analysis complete — ${parsed.error_count} error(s) found`);

        return res.status(200).json({
            result: resultMessage,
            suggestion: suggestionMessage,
            corrected_code: correctedCode,
            error_count: parsed.error_count || 0,
            severity: parsed.severity || "NONE",
            errors_found: parsed.errors_found || false
        });

    } catch (err) {
        console.error("❌ Groq API error:", err.message);

        // ── Deep fallback analysis when AI unavailable ──
        console.log("⚠️  Falling back to deep manual analysis...");

        let errors = [];
        let suggestions = [];
        const lines = trimmedCode.split("\n");

        if (lang === "PYTHON") {
            lines.forEach((line, i) => {
                const t = line.trim();
                const lineNum = i + 1;

                // Missing colons
                if (/^(if |elif |else:|for |while |def |class |try:|except|finally:|with )/.test(t) && !t.endsWith(":") && !t.endsWith("\\")) {
                    errors.push(`Line ${lineNum} [MAJOR]: Missing colon at end of '${t}'`);
                    suggestions.push(`Line ${lineNum}: Add ':' at the end → '${t}:'`);
                }
                // Print without parentheses
                if (/^print [^(]/.test(t)) {
                    errors.push(`Line ${lineNum} [MAJOR]: Python 3 requires print() with parentheses`);
                    suggestions.push(`Line ${lineNum}: Change 'print ${t.slice(6)}' to 'print(${t.slice(6)})'`);
                }
                // Assignment in condition
                if (/if .* = [^=]/.test(t) && !/==/.test(t)) {
                    errors.push(`Line ${lineNum} [MAJOR]: Possible assignment (=) used instead of comparison (==) in condition`);
                    suggestions.push(`Line ${lineNum}: Replace '=' with '==' in the if condition`);
                }
                // Indentation check
                if (t.length > 0 && line.startsWith("\t") && trimmedCode.includes("    ")) {
                    errors.push(`Line ${lineNum} [MINOR]: Mixed tabs and spaces detected`);
                    suggestions.push(`Line ${lineNum}: Use consistent indentation (4 spaces recommended)`);
                }
            });

            // Bracket matching
            const opens = (trimmedCode.match(/\(/g) || []).length;
            const closes = (trimmedCode.match(/\)/g) || []).length;
            if (opens !== closes) {
                errors.push(`[MAJOR]: Unmatched parentheses — ${opens} opening '(' and ${closes} closing ')'`);
                suggestions.push(`Check all your parentheses are properly opened and closed`);
            }
        }

        else if (lang === "JAVA") {
            lines.forEach((line, i) => {
                const t = line.trim();
                const lineNum = i + 1;

                // Missing semicolons
                if (t.length > 0 &&
                    !t.startsWith("//") && !t.startsWith("*") && !t.startsWith("/*") &&
                    !t.endsWith("{") && !t.endsWith("}") && !t.endsWith(";") &&
                    !t.startsWith("@") && !t.startsWith("class ") && !t.startsWith("public class") &&
                    !t.startsWith("import ") && !t.startsWith("package ") &&
                    !t.endsWith(")") && t.includes(" ") && !t.startsWith("if") &&
                    !t.startsWith("for") && !t.startsWith("while") && !t.startsWith("else")) {
                    errors.push(`Line ${lineNum} [MAJOR]: Possibly missing semicolon → '${t}'`);
                    suggestions.push(`Line ${lineNum}: Add semicolon at end → '${t};'`);
                }
                // String comparison
                if (t.includes("== \"") || t.includes("!= \"")) {
                    errors.push(`Line ${lineNum} [MAJOR]: Use .equals() for String comparison, not == or !=`);
                    suggestions.push(`Line ${lineNum}: Replace '==' with '.equals()' for string comparison`);
                }
                // System.out.println without semicolon  
                if (t.startsWith("System.out") && !t.endsWith(";")) {
                    errors.push(`Line ${lineNum} [MAJOR]: Missing semicolon after System.out statement`);
                    suggestions.push(`Line ${lineNum}: Add ';' at end of System.out statement`);
                }
            });

            // Bracket matching
            const curlOpen = (trimmedCode.match(/\{/g) || []).length;
            const curlClose = (trimmedCode.match(/\}/g) || []).length;
            if (curlOpen !== curlClose) {
                errors.push(`[MAJOR]: Unmatched curly braces — ${curlOpen} opening '{' and ${curlClose} closing '}'`);
                suggestions.push("Check all your curly braces are properly paired");
            }
            const parenOpen = (trimmedCode.match(/\(/g) || []).length;
            const parenClose = (trimmedCode.match(/\)/g) || []).length;
            if (parenOpen !== parenClose) {
                errors.push(`[MAJOR]: Unmatched parentheses — ${parenOpen} opening '(' and ${parenClose} closing ')'`);
                suggestions.push("Check all your parentheses are properly paired");
            }
        }

        else if (lang === "C") {
            lines.forEach((line, i) => {
                const t = line.trim();
                const lineNum = i + 1;

                if (t.length > 0 &&
                    !t.startsWith("//") && !t.startsWith("*") && !t.startsWith("/*") &&
                    !t.startsWith("#") && !t.endsWith("{") && !t.endsWith("}") &&
                    !t.endsWith(";") && !t.endsWith(",") && !t.endsWith("\\") &&
                    !t.startsWith("if") && !t.startsWith("for") && !t.startsWith("while") &&
                    !t.startsWith("else") && !t.startsWith("do") && t.length > 3) {
                    errors.push(`Line ${lineNum} [MAJOR]: Possibly missing semicolon → '${t}'`);
                    suggestions.push(`Line ${lineNum}: Add ';' at the end → '${t};'`);
                }
                // gets() usage
                if (t.includes("gets(")) {
                    errors.push(`Line ${lineNum} [MAJOR]: 'gets()' is unsafe and deprecated — causes buffer overflow`);
                    suggestions.push(`Line ${lineNum}: Replace 'gets()' with 'fgets(buffer, size, stdin)'`);
                }
                // scanf without &
                if (t.includes("scanf") && t.includes("%d") && !t.includes("&") && !t.includes("->")) {
                    errors.push(`Line ${lineNum} [MAJOR]: 'scanf' for integer likely missing '&' address operator`);
                    suggestions.push(`Line ${lineNum}: Add '&' before variable name in scanf — e.g., scanf("%d", &var)`);
                }
                // Wrong printf format
                if (t.includes("printf") && t.includes("%d") && t.includes("float")) {
                    errors.push(`Line ${lineNum} [MAJOR]: Wrong format specifier — use '%f' for float, not '%d'`);
                    suggestions.push(`Line ${lineNum}: Replace '%d' with '%f' for float variables`);
                }
            });

            const curlOpen = (trimmedCode.match(/\{/g) || []).length;
            const curlClose = (trimmedCode.match(/\}/g) || []).length;
            if (curlOpen !== curlClose) {
                errors.push(`[MAJOR]: Unmatched curly braces — ${curlOpen} '{' and ${curlClose} '}'`);
                suggestions.push("Check all your curly braces are properly paired");
            }

            if (!trimmedCode.includes("#include")) {
                errors.push(`[MAJOR]: Missing #include directive — likely need #include <stdio.h>`);
                suggestions.push("Add #include <stdio.h> at the top for standard input/output functions");
            }
        }

        else if (lang === "JAVASCRIPT") {
            lines.forEach((line, i) => {
                const t = line.trim();
                const lineNum = i + 1;

                // == instead of ===
                if (/[^=!<>]==[^=]/.test(t) && !t.startsWith("//")) {
                    errors.push(`Line ${lineNum} [MINOR]: Use '===' instead of '==' for strict comparison`);
                    suggestions.push(`Line ${lineNum}: Replace '==' with '===' for type-safe comparison`);
                }
                // var usage
                if (t.startsWith("var ")) {
                    errors.push(`Line ${lineNum} [MINOR]: Avoid 'var' — use 'let' or 'const' instead`);
                    suggestions.push(`Line ${lineNum}: Replace 'var' with 'const' (if not reassigned) or 'let'`);
                }
                // console.log left in code
                if (t.includes("console.log") && !t.startsWith("//")) {
                    errors.push(`Line ${lineNum} [MINOR]: console.log() found — remove before production`);
                    suggestions.push(`Line ${lineNum}: Remove or comment out console.log statements`);
                }
            });

            const curlOpen = (trimmedCode.match(/\{/g) || []).length;
            const curlClose = (trimmedCode.match(/\}/g) || []).length;
            if (curlOpen !== curlClose) {
                errors.push(`[MAJOR]: Unmatched curly braces — ${curlOpen} '{' and ${curlClose} '}'`);
                suggestions.push("Check all your curly braces are properly paired");
            }
            const parenOpen = (trimmedCode.match(/\(/g) || []).length;
            const parenClose = (trimmedCode.match(/\)/g) || []).length;
            if (parenOpen !== parenClose) {
                errors.push(`[MAJOR]: Unmatched parentheses — ${parenOpen} '(' and ${parenClose} ')'`);
                suggestions.push("Check all your parentheses are properly paired");
            }
            const bracketOpen = (trimmedCode.match(/\[/g) || []).length;
            const bracketClose = (trimmedCode.match(/\]/g) || []).length;
            if (bracketOpen !== bracketClose) {
                errors.push(`[MAJOR]: Unmatched square brackets — ${bracketOpen} '[' and ${bracketClose} ']'`);
                suggestions.push("Check all your square brackets are properly paired");
            }
        }

        else if (lang === "HTML") {
            // Check for unclosed tags
            const tagPattern = /<([a-zA-Z][a-zA-Z0-9]*)[^>]*>/g;
            const closePattern = /<\/([a-zA-Z][a-zA-Z0-9]*)>/g;
            const selfClosing = ["br", "hr", "img", "input", "meta", "link", "area", "base", "col", "embed", "param", "source", "track", "wbr"];
            let openTags = [];
            let match;
            while ((match = tagPattern.exec(trimmedCode)) !== null) {
                if (!selfClosing.includes(match[1].toLowerCase())) {
                    openTags.push(match[1].toLowerCase());
                }
            }
            while ((match = closePattern.exec(trimmedCode)) !== null) {
                const idx = openTags.lastIndexOf(match[1].toLowerCase());
                if (idx !== -1) openTags.splice(idx, 1);
            }
            if (openTags.length > 0) {
                errors.push(`[MAJOR]: Unclosed HTML tags detected: <${openTags.join(">, <")}>`);
                suggestions.push(`Add closing tags: </${openTags.join(">, </")}>`);
            }
            if (!trimmedCode.includes("<!DOCTYPE")) {
                errors.push(`[MINOR]: Missing <!DOCTYPE html> declaration`);
                suggestions.push("Add <!DOCTYPE html> as the very first line");
            }
            if (!trimmedCode.toLowerCase().includes("<title>")) {
                errors.push(`[MINOR]: Missing <title> tag in <head>`);
                suggestions.push("Add <title>Your Page Title</title> inside <head>");
            }
            // img without alt
            if (/<img[^>]*>/.test(trimmedCode) && !/<img[^>]*alt/.test(trimmedCode)) {
                errors.push(`[MINOR]: <img> tag missing 'alt' attribute`);
                suggestions.push("Add alt=\"description\" to all <img> tags for accessibility");
            }
        }

        const result = errors.length > 0
            ? `Found ${errors.length} error(s) [Fallback Analysis — connect Groq for deeper analysis]\n\n` + errors.join("\n")
            : "No obvious errors found. Note: Connect Groq API for deeper AI-powered analysis.";

        const suggestion = suggestions.length > 0
            ? suggestions.join("\n")
            : "Code looks good at basic level. Use Groq API for comprehensive analysis.";

        db.query(
            "INSERT INTO history (user_email, language, code, result) VALUES (?, ?, ?, ?)",
            [req.session.user.email, lang, trimmedCode, result],
            (err) => {
                if (err) console.error("History insert error:", err.message);
            }
        );

        return res.status(200).json({
            result,
            suggestion,
            corrected_code: "",
            error_count: errors.length,
            severity: errors.length > 3 ? "HIGH" : errors.length > 0 ? "MEDIUM" : "NONE",
            errors_found: errors.length > 0
        });
    }
});


// ─────────────────────────────────────────────
// HISTORY (protected)
// ─────────────────────────────────────────────
app.get("/history", requireLogin, (req, res) => {
    db.query(
        "SELECT language, code, result, created_at FROM history WHERE user_email = ? ORDER BY created_at DESC LIMIT 20",
        [req.session.user.email],
        (err, results) => {
            if (err) {
                console.error("History fetch error:", err.message);
                return res.status(500).json({ message: "Failed to fetch history." });
            }
            return res.status(200).json(results);
        }
    );
});


// ─────────────────────────────────────────────
// LOGOUT
// ─────────────────────────────────────────────
app.get("/logout", (req, res) => {
    req.session.destroy((err) => {
        if (err) {
            console.error("Logout error:", err);
            return res.status(500).json({ message: "Logout failed" });
        }
        const acceptsHTML = req.headers.accept && req.headers.accept.includes("text/html");
        if (acceptsHTML) {
            res.redirect("/login.html");
        } else {
            res.json({ message: "Logged out successfully" });
        }
    });
});


// ─────────────────────────────────────────────
// START SERVER
// ─────────────────────────────────────────────
app.listen(3000, () => {
    console.log("🚀 Server running at http://localhost:3000");
    console.log("🤖 AI Engine: Groq (llama-3.3-70b-versatile)");
    console.log("📊 Supported: Python, Java, JavaScript, C/C++, HTML");
});