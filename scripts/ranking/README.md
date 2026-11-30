# Prototipe ranking komoditas greenhouse

Prototipe ini menyaring melon, cabai, dan mentimun lewat mesin screening Automotion, lalu memakai XGBoost dengan objektif `rank:ndcg` untuk mengurutkan kandidat yang lolos. Hasilnya diekspor sebagai JSON untuk uji lokal.

## Coba dengan data sintetis

Jalankan dari root repo di Windows CMD.

```cmd
py -m pip install -r scripts/ranking/requirements.txt
node scripts/ranking/export-candidates.js --demo > "%TEMP%\automotion-candidates.json"
py scripts/ranking/rank.py train "%TEMP%\automotion-candidates.json" "%TEMP%\automotion-demo-model.json" --holdout-site demo-7 --holdout-site demo-8
py scripts/ranking/rank.py rank "%TEMP%\automotion-candidates.json" "%TEMP%\automotion-demo-model.json"
```

Perintah latih melaporkan NDCG@3 dan tingkat kecocokan pilihan pertama untuk XGBoost dan baseline aturan. Kedua metrik dihitung pada kelompok pembanding yang sama dari lokasi uji. Dataset sintetis ini dibuat untuk menguji alur perangkat lunak dan belum mengukur kualitas rekomendasi agronomis.

## Gunakan penilaian agronom

```cmd
node scripts/ranking/export-candidates.js --template > ranking-input.json
node scripts/ranking/export-candidates.js ranking-input.json > ranking-candidates.json
```

Isi JSON dengan satu kasus per pasangan `site` dan `season`. Pakai ID lokasi yang sama untuk seluruh musim pada lokasi yang sama. Isi `profile` dengan batas greenhouse dan `input` dengan kondisi budidaya. Agronom memberi `labels` untuk setiap komoditas yang benar-benar dinilai, dengan skala 0 (prioritas rendah) sampai 3 (prioritas tinggi). Isian yang belum dinilai tetap `null`.

Training memakai grup dengan minimal dua kandidat berlabel dan minimal dua nilai label berbeda. Tentukan lokasi uji menggunakan `--holdout-site` untuk menahan semua musim lokasi itu dari pelatihan. Hasil `rank` menampilkan `rank_score` sebagai skor urutan relatif, serta `excluded` dengan faktor pembatas dari screening. Skor relatif dipakai untuk urutan kandidat dalam kasus yang sama. Jika ada kandidat dari komoditas yang belum terlihat saat training, urutan untuk seluruh kasus itu mengikuti baseline.
