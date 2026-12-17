# Raw data sources

`npm run data` downloads these into `tools/.raw/` when they are missing, then rebuilds
`public/data/`. The raw folder is not deployed and is ignored by git.

| Data | Source | License |
| --- | --- | --- |
| fsaverage pial/white surfaces, sulc, curv (164k) | TemplateFlow `tpl-fsaverage` (https://templateflow.s3.amazonaws.com) | FreeSurfer Software License |
| Desikan-Killiany labels (curated) | TemplateFlow `tpl-fsaverage`, `atlas-Desikan2006` | FreeSurfer Software License |
| MASSP 2.0 subcortical labels | TemplateFlow `tpl-MNI152NLin2009cAsym`, `atlas-MASSP20` | CC BY 4.0 |
| Cerebellar lobules | TemplateFlow `tpl-MNI152NLin6Asym`, `atlas-Diedrichsen2009` | CC BY 4.0 |
| Harvard-Oxford subcortical (brainstem, white matter) | TemplateFlow `tpl-MNI152NLin6Asym`, `atlas-HOSPA`, th25 | CC BY-SA 4.0 |
| Hypothalamus, pineal, pituitary | BodyParts3D 4.0 (https://dbarchive.biosciencedbc.jp/data/bodyparts3d/LATEST) | CC BY 4.0 |

The user-facing credits page is `public/credits.html`.
