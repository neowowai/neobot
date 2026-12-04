# settings-loader

Loads the service's settings from a JSON file and merges them over built-in defaults.

## Choosing the file

`CONFIG_PATH` is the path of the settings file, relative to the working directory.
When `CONFIG_PATH` is unset or empty, `config/default.json` is used.

## Data

`data/customers.csv` is the sample data set the import job reads in development.
