const path = require("path");

const MiniCssExtractPlugin = require("mini-css-extract-plugin");
const CssMinimizerPlugin = require("css-minimizer-webpack-plugin");
const TerserJSPlugin = require("terser-webpack-plugin");

module.exports = (env) => ({
  mode: env.mode || "production",
  stats: "minimal",
  infrastructureLogging: { level: "error" },
  entry: [
    path.resolve(`./themes/${env.theme}/assets/js/main.js`),
    path.resolve(`./themes/${env.theme}/assets/css/main.scss`)
  ],
  output: {
    filename: "[name].js",
    path: path.resolve(`./themes/${env.theme}/assets`, "dist"),
  },
  externals: {
    // require("jquery") is external and available
    // on the global var jQuery
    jquery: "jQuery",
  },
  plugins: [
    new MiniCssExtractPlugin({
      filename: "[name].css",
    })
  ],
  module: {
    rules: [
      {
        test: /\.m?js$/,
        exclude: /(node_modules)/,
        use: {
          loader: require.resolve("babel-loader"),
          options: {
            targets: ">= 0%",
            presets: [require.resolve("@babel/preset-env")],
          },
        },
      },
      {
        test: /\.css$/i,
        use: [
          MiniCssExtractPlugin.loader,
          {
            loader: require.resolve("css-loader"),
            options: { importLoaders: 1 },
          },
          {
            loader: require.resolve("postcss-loader"),
            options: {
              postcssOptions: {
                plugins: [
                  [require.resolve("autoprefixer")],
                ],
              },
            },
          },
        ],
      },
      {
        test: /\.s(a|c)ss$/i,
        use: [
          MiniCssExtractPlugin.loader,
          {
            loader: require.resolve("css-loader"),
            options: { importLoaders: 1 },
          },
          {
            loader: require.resolve("postcss-loader"),
            options: {
              postcssOptions: {
                plugins: [
                  [require.resolve("autoprefixer")]
                ],
              },
            },
          },
          {
            loader: require.resolve("resolve-url-loader")
          },
          {
            loader: require.resolve("sass-loader"),
            options: {
              sourceMap: true,
            },
          },
        ],
      },
      {
        test: /\.(woff(2)?|ttf|eot|svg)(\?v=\d+\.\d+\.\d+)?$/,
        type: "asset/resource"
      },
      {
        test: /\.(png|jpg|jpeg|gif|svg)$/,
        type: "asset/resource"
      },
    ],
  },
  optimization: {
    minimize: true,
    minimizer: [
      new TerserJSPlugin({
        terserOptions: {
          output: {
            comments: false
          }
        }
      }),
      new CssMinimizerPlugin({
        minimizerOptions: {
          preset: [
            "default",
            {
              discardComments: { removeAll: true },
            },
          ],
        },
      }),
    ],
  }
});
