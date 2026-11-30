import argparse
import json
import math
from pathlib import Path

import numpy as np
import xgboost as xgb


def load_data(path):
    data = json.loads(path.read_text(encoding="utf-8-sig"))
    if data.get("version") != 1:
        raise ValueError("Gunakan JSON ekspor kandidat versi 1.")
    return data


def matrix(groups, schema, labelled=False):
    rows, sizes, labels = [], [], []
    for group in groups:
        candidates = group["candidates"]
        sizes.append(len(candidates))
        for row in candidates:
            rows.append([*row["features"], *(int(row["crop"] == crop) for crop in schema["crops"])])
            if labelled:
                labels.append(row["label"])
    values = np.asarray(rows, dtype=np.float32)
    result = xgb.DMatrix(values, label=labels if labelled else None)
    result.set_group(sizes)
    return result


def comparable(groups):
    for group in groups:
        rows = [row for row in group["candidates"] if row["label"] is not None]
        if len({row["label"] for row in rows}) >= 2:
            yield {**group, "candidates": rows}


def metrics(predictions, groups):
    ndcg, top1 = [], []
    for prediction, group in zip(predictions, groups):
        labels = {row["crop"]: row["label"] for row in group["candidates"]}
        ideal = sorted(labels.values(), reverse=True)
        actual = [labels[crop] for crop in prediction]
        def dcg(scores):
            return sum((2 ** value - 1) / math.log2(index + 2)
                       for index, value in enumerate(scores[:3]))
        ndcg.append(dcg(actual) / dcg(ideal))
        top1.append(actual[0] == ideal[0])
    return {"ndcg_at_3": sum(ndcg) / len(ndcg), "top1": sum(top1) / len(top1), "groups": len(groups)}


def predict(model, groups, schema):
    # Candidates are exported in the existing screening order, which also breaks ties.
    nonempty = [group for group in groups if group["candidates"]]
    scores = iter(model.predict(matrix(nonempty, schema))) if nonempty else iter(())
    return [
        sorted(
            [(row["crop"], float(next(scores))) for row in group["candidates"]],
            key=lambda row: -row[1],
        )
        for group in groups
    ]


def schema_for(data):
    return {key: data[key] for key in ("version", "features", "crops")}


def train(args, data):
    holdout = set(args.holdout_site)
    train_groups, test_groups = [], []
    groups = list(comparable(data["groups"]))
    for group in groups:
        (test_groups if group["site"] in holdout else train_groups).append(group)
    if set(group["site"] for group in test_groups) != holdout:
        raise ValueError("Setiap site uji harus punya minimal satu grup dengan dua label berbeda.")
    if not train_groups:
        raise ValueError("Butuh data latih berlabel dari site lain.")
    schema = schema_for(data)
    seen_crops = sorted({row["crop"] for g in train_groups for row in g["candidates"]})
    unknown_test_crops = {row["crop"] for g in test_groups for row in g["candidates"]} - set(seen_crops)
    if unknown_test_crops:
        raise ValueError("Komoditas yang belum ada di data latih: " + ", ".join(sorted(unknown_test_crops)))
    model = xgb.train(
        {"objective": "rank:ndcg", "tree_method": "hist", "max_depth": 3, "eta": 0.1,
         "seed": 2026, "nthread": 1},
        matrix(train_groups, schema, labelled=True), num_boost_round=40,
    )
    metadata = {"schema": schema, "source": data["source"], "seen_crops": seen_crops}
    model.set_attr(automotion=json.dumps(metadata))
    model.save_model(args.model)
    prediction = predict(model, test_groups, schema)
    return {
        "source": data["source"], "holdout_sites": sorted(holdout), "training_groups": len(train_groups),
        "xgboost": metrics([[crop for crop, _ in rows] for rows in prediction], test_groups),
        "baseline": metrics([[row["crop"] for row in g["candidates"]] for g in test_groups], test_groups),
    }


def rank(args, data):
    model = xgb.Booster()
    model.load_model(args.model)
    metadata = json.loads(model.attr("automotion") or "{}")
    schema = schema_for(data)
    if metadata.get("schema") != schema:
        raise ValueError("Skema kandidat berbeda dari skema model.")
    trained = set(metadata["seen_crops"])
    groups = data["groups"]
    supported = [g for g in groups if all(row["crop"] in trained for row in g["candidates"])]
    predictions = iter(predict(model, supported, schema))
    result = []
    for group in groups:
        unsupported = any(row["crop"] not in trained for row in group["candidates"])
        if unsupported:
            rows = [{"crop": row["crop"], "baseline_score": row["baselineScore"]} for row in group["candidates"]]
        else:
            rows = [{"crop": crop, "rank_score": score} for crop, score in next(predictions)]
        result.append({"site": group["site"], "season": group["season"],
                       "method": "baseline" if unsupported else "xgboost",
                       "ranked": rows, "excluded": group["excluded"]})
    return {"model_training_source": metadata["source"], "results": result}


def main():
    parser = argparse.ArgumentParser(description="Uji ranking komoditas greenhouse dengan XGBoost.")
    commands = parser.add_subparsers(dest="command", required=True)
    for name in ("train", "rank"):
        command = commands.add_parser(name)
        command.add_argument("input", type=Path)
        command.add_argument("model", type=Path)
        if name == "train":
            command.add_argument("--holdout-site", action="append", required=True)
    args = parser.parse_args()
    try:
        data = load_data(args.input)
        result = train(args, data) if args.command == "train" else rank(args, data)
        print(json.dumps(result, indent=2, allow_nan=False))
    except (ValueError, KeyError, OSError, xgb.core.XGBoostError) as error:
        parser.exit(1, str(error) + "\n")


if __name__ == "__main__":
    main()
