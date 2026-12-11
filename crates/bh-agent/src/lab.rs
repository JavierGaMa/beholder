use serde_json::{Value, json};
use std::path::{Path, PathBuf};

fn tests_under(root: &Path, dir: &Path, out: &mut Vec<String>) {
    let Ok(entries) = std::fs::read_dir(dir) else { return };
    let mut paths: Vec<PathBuf> = entries.flatten().map(|entry| entry.path()).collect();
    paths.sort();
    for path in paths {
        if path.is_dir() {
            tests_under(root, &path, out);
        } else if path.extension().is_some_and(|ext| ext == "yaml") && path.file_name().is_some_and(|name| name != "suite.config.yaml") {
            out.push(path.strip_prefix(root).unwrap_or(&path).display().to_string());
        }
    }
}

fn safe(name: &str) -> bool {
    !name.is_empty() && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.') && !name.contains("..")
}

fn row_dir(dir: &Path, matrix_file: &str, row: &str) -> PathBuf {
    let stem = Path::new(matrix_file).file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
    dir.join("runs").join(stem).join(row)
}

fn last_run(dir: &Path, matrix_file: &str, row: &str) -> Value {
    std::fs::read_to_string(row_dir(dir, matrix_file, row).join("run.json"))
        .ok()
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or(Value::Null)
}

pub fn run_row(
    dir: &Path,
    program: &[String],
    matrix_file: &str,
    row: &str,
    serial: Option<&str>,
    mut progress: impl FnMut(&Value),
) -> Result<Value, String> {
    let file = matrix_file.strip_prefix("matrices/").unwrap_or(matrix_file);
    if !safe(file) || !safe(row) {
        return Err(format!("invalid matrix or row name: {matrix_file} {row}"));
    }
    let matrix_file = format!("matrices/{file}");
    let text = std::fs::read_to_string(dir.join(&matrix_file)).map_err(|e| format!("{matrix_file}: {e}"))?;
    let matrix: Value = toml::from_str(&text).map_err(|e| format!("{matrix_file}: {e}"))?;
    let test = matrix["test"].as_str().ok_or(format!("{matrix_file} has no test"))?;
    let vars = matrix["rows"]
        .as_array()
        .and_then(|rows| rows.iter().find(|r| r["name"] == row))
        .ok_or(format!("{matrix_file} has no row {row}"))?["vars"]
        .clone();
    let out = row_dir(dir, &matrix_file, row);
    std::fs::create_dir_all(&out).map_err(|e| e.to_string())?;
    let (bin, base) = program.split_first().ok_or("no argent program")?;
    let mut command = std::process::Command::new(bin);
    command.args(base).args(["e2e", "run", test, "--json-stream", "--output"]).arg(&out).current_dir(dir);
    if let Some(serial) = serial {
        command.args(["--device", serial]);
    }
    for (name, value) in vars.as_object().into_iter().flatten() {
        let value = value.as_str().map(str::to_owned).unwrap_or_else(|| value.to_string());
        command.arg("--var").arg(format!("{name}={value}"));
    }
    let mut child = command
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        .spawn()
        .map_err(|e| format!("cannot start argent: {e}"))?;
    let stderr = child.stderr.take();
    let errors = std::thread::spawn(move || {
        let mut text = String::new();
        if let Some(mut stderr) = stderr {
            let _ = std::io::Read::read_to_string(&mut stderr, &mut text);
        }
        text
    });
    let mut result = None;
    if let Some(stdout) = child.stdout.take() {
        for line in std::io::BufRead::lines(std::io::BufReader::new(stdout)).map_while(Result::ok) {
            let Some(start) = line.find('{') else { continue };
            let Ok(event) = serde_json::from_str::<Value>(line[start..].trim()) else { continue };
            match event["event"].as_str() {
                Some("progress") => progress(&event["data"]),
                Some("result") => result = Some(event["data"].clone()),
                _ => {}
            }
        }
    }
    let _ = child.wait();
    let errors = errors.join().unwrap_or_default();
    let mut result = result.ok_or_else(|| {
        let tail: Vec<&str> = errors.lines().rev().take(5).collect();
        format!("argent gave no result: {}", tail.into_iter().rev().collect::<Vec<_>>().join("\n"))
    })?;
    result["vars"] = vars;
    let json = serde_json::to_string_pretty(&result).map_err(|e| e.to_string())?;
    std::fs::write(out.join("run.json"), json).map_err(|e| e.to_string())?;
    Ok(result)
}

pub fn read(dir: &Path) -> Value {
    let mut tests = Vec::new();
    tests_under(dir, &dir.join(".argent").join("e2e"), &mut tests);
    let mut files: Vec<PathBuf> = std::fs::read_dir(dir.join("matrices"))
        .map(|entries| entries.flatten().map(|entry| entry.path()).collect())
        .unwrap_or_default();
    files.retain(|path| path.extension().is_some_and(|ext| ext == "toml"));
    files.sort();
    let mut matrices = Vec::new();
    let mut problems = Vec::new();
    for path in files {
        let name = path.strip_prefix(dir).unwrap_or(&path).display().to_string();
        let parsed = std::fs::read_to_string(&path)
            .map_err(|e| e.to_string())
            .and_then(|text| toml::from_str::<Value>(&text).map_err(|e| e.to_string()));
        match parsed {
            Ok(mut matrix) => {
                if let Some(rows) = matrix["rows"].as_array_mut() {
                    for row in rows {
                        let last = row["name"].as_str().map(|r| last_run(dir, &name, r)).unwrap_or(Value::Null);
                        row["last"] = last;
                    }
                }
                matrix["file"] = Value::from(name);
                matrices.push(matrix);
            }
            Err(error) => problems.push(json!({ "file": name, "error": error })),
        }
    }
    json!({ "dir": dir.display().to_string(), "tests": tests, "matrices": matrices, "problems": problems })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lists_tests_and_matrices_and_reports_broken_matrices() {
        let dir = std::env::temp_dir().join(format!("bh-lab-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join(".argent/e2e/app/flow")).unwrap();
        std::fs::create_dir_all(dir.join("matrices")).unwrap();
        std::fs::write(dir.join(".argent/e2e/app/flow/add.yaml"), "version: 2\n").unwrap();
        std::fs::write(dir.join(".argent/e2e/app/flow/suite.config.yaml"), "tests: [add]\n").unwrap();
        std::fs::write(
            dir.join("matrices/add.toml"),
            "test = \".argent/e2e/app/flow/add.yaml\"\n[[rows]]\nname = \"one\"\nvars = { product = \"0\" }\n",
        )
        .unwrap();
        std::fs::write(dir.join("matrices/broken.toml"), "test = \n").unwrap();
        let lab = read(&dir);
        assert_eq!(lab["tests"], json!([".argent/e2e/app/flow/add.yaml"]));
        assert_eq!(lab["matrices"][0]["file"], "matrices/add.toml");
        assert_eq!(lab["matrices"][0]["rows"][0]["vars"]["product"], "0");
        assert_eq!(lab["problems"][0]["file"], "matrices/broken.toml");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_row_runs_with_its_vars_and_its_result_shows_on_the_next_read() {
        let dir = std::env::temp_dir().join(format!("bh-lab-run-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("matrices")).unwrap();
        std::fs::write(
            dir.join("matrices/add.toml"),
            "test = \"t.yaml\"\n[[rows]]\nname = \"one\"\nvars = { product = \"3\" }\n",
        )
        .unwrap();
        let script = r#"printf '\033]633;P\a'; echo "{\"event\":\"progress\",\"data\":{\"index\":0,\"status\":\"pass\"}}"; echo "{\"event\":\"result\",\"data\":{\"ok\":true,\"args\":\"$*\"}}""#;
        let program = vec!["sh".to_string(), "-c".to_string(), script.to_string(), "argent".to_string()];
        let mut seen = Vec::new();
        let result = run_row(&dir, &program, "matrices/add.toml", "one", Some("emulator-5554"), |p| seen.push(p.clone())).unwrap();
        assert_eq!(seen, vec![json!({ "index": 0, "status": "pass" })]);
        let args = result["args"].as_str().unwrap();
        assert!(args.starts_with("e2e run t.yaml --json-stream --output "), "{args}");
        assert!(args.ends_with("--device emulator-5554 --var product=3"), "{args}");
        let lab = read(&dir);
        assert_eq!(lab["matrices"][0]["rows"][0]["last"]["ok"], true);
        assert_eq!(lab["matrices"][0]["rows"][0]["last"]["vars"]["product"], "3");
        assert!(run_row(&dir, &program, "../add.toml", "one", None, |_| {}).is_err());
        assert!(run_row(&dir, &program, "add.toml", "missing", None, |_| {}).is_err());
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
